import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import net from 'node:net';
import {readFile,mkdir,writeFile} from 'node:fs/promises';
import mysql from 'mysql2/promise';
import {openDatabase,today} from '../server/database.mjs';

// Isolated schema and loopback SMTP only. Never deliver to external recipients.
const originalName=process.env.DB_NAME,name='appointment_qa_'+randomUUID().replaceAll('-','');
assert.match(name,/^appointment_qa_[a-f0-9]{32}$/);assert.notEqual(name,originalName);
const config={host:process.env.DB_HOST||'127.0.0.1',port:Number(process.env.DB_PORT)||3306,user:process.env.DB_USER||'root',password:process.env.DB_PASSWORD||'',connectTimeout:5000};
Object.assign(process.env,{APP_ENV:'test',NODE_ENV:'development',DB_NAME:name,REQUIRE_CLIENT_EMAIL_VERIFICATION:'false',NOTIFICATION_INTERVAL_MS:'3600000'});
for(const key of ['SMTP_HOST','SMTP_PORT','SMTP_SECURE','SMTP_USER','SMTP_PASSWORD','SMTP_FROM'])delete process.env[key];
const output=new URL('./evidence-email-templates/',import.meta.url),messages=[],sockets=new Set(),checks=[];
const pass=message=>{checks.push(message);console.log('PASS: '+message);};
let admin,database,smtp,created=false;
try{
 await mkdir(output,{recursive:true});admin=await mysql.createConnection(config);assert.equal((await admin.query('SELECT SCHEMA_NAME FROM information_schema.SCHEMATA WHERE SCHEMA_NAME=?',[name]))[0].length,0);created=true;
 const seed=JSON.parse(await readFile(new URL('../server/seed.json',import.meta.url),'utf8'));database=await openDatabase({database:name,seed:{...seed,INITIAL_APPOINTMENTS:[],INITIAL_ACTIVITY:[]}});await admin.changeUser({database:name});
 smtp=net.createServer(socket=>{
  sockets.add(socket);socket.on('close',()=>sockets.delete(socket));socket.setEncoding('utf8');socket.write('220 localhost SMTP template QA\r\n');let buffer='',dataMode=false,to=[];
  socket.on('data',chunk=>{buffer+=chunk;while(buffer.length){
   if(dataMode){const end=buffer.indexOf('\r\n.\r\n');if(end<0)return;messages.push({to,raw:buffer.slice(0,end)});buffer=buffer.slice(end+5);to=[];dataMode=false;socket.write('250 accepted\r\n');continue;}
   const end=buffer.indexOf('\r\n');if(end<0)return;const line=buffer.slice(0,end);buffer=buffer.slice(end+2);
   if(/^(EHLO|HELO)/i.test(line))socket.write('250-localhost\r\n250 8BITMIME\r\n');
   else if(/^MAIL FROM:/i.test(line))socket.write('250 OK\r\n');
   else if(/^RCPT TO:/i.test(line)){to.push(line.slice(8).trim());socket.write('250 OK\r\n');}
   else if(/^DATA$/i.test(line)){dataMode=true;socket.write('354 End with dot\r\n');}
   else if(/^QUIT$/i.test(line)){socket.end('221 Bye\r\n');return;}else socket.write('250 OK\r\n');
  }});socket.on('error',()=>{});
 });await new Promise(resolve=>smtp.listen(0,'127.0.0.1',resolve));
 Object.assign(process.env,{SMTP_HOST:'127.0.0.1',SMTP_PORT:String(smtp.address().port),SMTP_FROM:'Meridian QA <office@example.test>',SMTP_SECURE:'false'});
 const users=await database.accounts.users(),executive=users.find(user=>user.role==='executive'&&user.executiveId==='exec-1'),assistant=users.find(user=>user.role==='assistant');
 const registration=await database.accounts.registerClient({name:'Template QA Client',email:'template-client@example.test',organization:'Synthetic QA',phone:'09171234567',password:'TemplateClientPass123!'}),client=registration.user;
 const date=new Date(Date.parse(today()+'T00:00:00Z')+14*86400000).toISOString().slice(0,10),nextDate=new Date(Date.parse(date+'T00:00:00Z')+86400000).toISOString().slice(0,10);
 const input={clientName:client.name,clientEmail:client.email,clientOrg:'Synthetic QA',clientPhone:'09171234567',purpose:'Professional template check <QA>',notes:'Internal notes must not appear in email',executiveId:'exec-1',date,startTime:'10:00',duration:30};
 const save=async data=>(await database.save(data,null,client.name,{user:client})).appointment;
 const action=async(a,kind,data={},user=executive)=>(await database.action(a.id,kind,{updatedAt:a.updatedAt,...data},user.name,{user})).appointment;
 let appointment=await save(input);appointment=await action(appointment,'approve');appointment=await action(appointment,'reschedule',{date:nextDate,startTime:'11:00',duration:45,reason:'Updated meeting schedule'},assistant);
 assert.equal(appointment.status,'pending');await database.notifications.tick();assert.equal(messages.length,12);
 const clientMail=messages.filter(message=>message.to.includes('<'+client.email+'>'));assert.equal(clientMail.length,3);
 const readable=clientMail.map(message=>message.raw.replace(/=\r\n/g,'')),confirmed=readable.find(raw=>raw.includes('Your appointment is confirmed')),firstRequest=readable.find(raw=>raw.includes('Your request has been received')&&raw.includes('10:00 AM')),movedRequest=readable.find(raw=>raw.includes('Your request has been received')&&raw.includes('11:00 AM'));
 assert.ok(confirmed);assert.ok(firstRequest);assert.ok(movedRequest);assert.ok(!firstRequest.includes('11:00 AM'));assert.ok(!confirmed.includes('11:00 AM'));
 for(const message of messages){assert.match(message.raw,/Content-Type: text\/plain/);assert.match(message.raw,/Content-Type: text\/html/);assert.match(message.raw,/Content-Type: image\/png/);assert.match(message.raw,/Content-ID: <meridian-mark@appointment.local>/);assert.ok(!message.raw.includes('Internal notes must not appear'));}
 assert.ok(!messages.some(message=>message.to.some(address=>/robert\.hargrove|victoria\.santos/.test(address))));
 pass('Real booking, approval and rescheduling preserve event-time details, owner/selected-executive routing and multipart email with embedded logo');
 await action(appointment,'cancel',{reason:'Client requested cancellation'},client);await database.notifications.tick();
 assert.ok(messages.filter(message=>message.to.includes('<'+client.email+'>')).at(-1).raw.replace(/=\r\n/g,'').includes('Your appointment has been cancelled'));
 let second=await save({...input,startTime:'14:00'});await action(second,'decline',{reason:'Executive unavailable'});await database.notifications.tick();
 const declined=messages.filter(message=>message.to.includes('<'+client.email+'>')).map(message=>message.raw.replace(/=\r\n/g,'')).find(raw=>raw.includes('Appointment request declined'));assert.ok(declined);assert.ok(declined.includes('Executive unavailable'));
 pass('Cancellation and Executive decline deliver distinct professional copy and the recorded reason to the Client');
 second=await save({...input,startTime:'15:00'});second=await action(second,'approve');await database.notifications.tick();
 await database.notifications.savePreferences(client,{confirmations:true,rescheduling:true,cancellations:true,reminders:true,conflicts:true});
 await database.notifications.savePreferences(executive,{confirmations:true,rescheduling:true,cancellations:true,reminders:true,conflicts:true});
 const before=messages.length;await database.notifications.event(second,'reminder');await database.notifications.tick();assert.equal(messages.length-before,2);await database.notifications.tick();assert.equal(messages.length-before,2);
 assert.ok(messages.at(-1).raw.replace(/=\r\n/g,'').includes('Upcoming appointment reminder'));
 pass('Reminder templates respect recipient preferences and repeated worker ticks do not resend delivered messages');
 // Exercise older queued records without the new snapshot; never borrow current appointment details.
 await admin.query("INSERT INTO notifications (id,user_id,appointment_id,event_key,occurred_at,data) VALUES (?,?,?,?,?,?)",['NTF-legacy-template',client.id,second.id,'legacy-template',new Date().toISOString(),JSON.stringify({appointmentId:second.id,action:'updated',title:'Appointment updated',body:'Previously queued appointment summary'})]);
 await admin.query('INSERT INTO notification_outbox (id,recipient) VALUES (?,?)',['NTF-legacy-template',client.email]);await database.notifications.tick();
 assert.ok(messages.at(-1).raw.replace(/=\r\n/g,'').includes('Previously queued appointment summary'));assert.match(messages.at(-1).raw,/Content-Type: image\/png/);
 const states=(await admin.query('SELECT status FROM notification_outbox'))[0];assert.ok(states.every(row=>row.status==='sent'));
 pass('Legacy queued messages still send with the shared branded layout and logo; every captured delivery is marked Sent');
 await writeFile(new URL('confirmed.eml',output),clientMail.find(message=>message.raw.replace(/=\r\n/g,'').includes('Your appointment is confirmed')).raw);await writeFile(new URL('results.json',output),JSON.stringify({passed:true,checks,capturedMessages:messages.length,externalMessagesSent:0},null,2));
}finally{
 for(const socket of sockets)socket.destroy();if(smtp)await new Promise(resolve=>smtp.close(resolve));if(database)await database.close();
 if(admin){try{if(created&&/^appointment_qa_[a-f0-9]{32}$/.test(name)&&name!==originalName)await admin.query('DROP DATABASE IF EXISTS '+mysql.escapeId(name));}finally{await admin.end();}}
}
