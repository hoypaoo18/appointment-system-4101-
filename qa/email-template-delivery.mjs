import assert from 'node:assert/strict';
import {createHash,randomUUID} from 'node:crypto';
import {createServer} from 'node:http';
import {fileURLToPath} from 'node:url';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import net from 'node:net';
import {readFile,mkdir,writeFile} from 'node:fs/promises';
import mysql from 'mysql2/promise';
import {openDatabase,today} from '../server/database.mjs';
import {webHandler} from '../server/web-handler.mjs';
import {chromium,expect} from '@playwright/test';

// Isolated schema and loopback SMTP only. Never deliver to external recipients.
const originalName=process.env.DB_NAME,name='appointment_qa_'+randomUUID().replaceAll('-','');
assert.match(name,/^appointment_qa_[a-f0-9]{32}$/);assert.notEqual(name,originalName);
const config={host:process.env.DB_HOST||'127.0.0.1',port:Number(process.env.DB_PORT)||3306,user:process.env.DB_USER||'root',password:process.env.DB_PASSWORD||'',connectTimeout:5000};
Object.assign(process.env,{APP_ENV:'test',NODE_ENV:'development',DB_NAME:name,REQUIRE_CLIENT_EMAIL_VERIFICATION:'false',NOTIFICATION_MODE:'cron',REMINDER_MINUTES:'60'});
for(const key of ['SMTP_HOST','SMTP_PORT','SMTP_SECURE','SMTP_USER','SMTP_PASSWORD','SMTP_FROM','SMTP_ALLOWED_RECIPIENTS'])delete process.env[key];
const output=new URL('./evidence-email-templates/',import.meta.url),messages=[],sockets=new Set(),checks=[];
const pass=message=>{checks.push(message);console.log('PASS: '+message);};
let admin,database,smtp,server,browser,created=false;
let authAttempts=0, authResponse=null;
try{
 await mkdir(output,{recursive:true});admin=await mysql.createConnection(config);assert.equal((await admin.query('SELECT SCHEMA_NAME FROM information_schema.SCHEMATA WHERE SCHEMA_NAME=?',[name]))[0].length,0);created=true;
 const seed=JSON.parse(await readFile(new URL('../server/seed.json',import.meta.url),'utf8'));database=await openDatabase({database:name,seed:{...seed,INITIAL_APPOINTMENTS:[],INITIAL_ACTIVITY:[]}});await admin.changeUser({database:name});
 smtp=net.createServer(socket=>{
  sockets.add(socket);socket.on('close',()=>sockets.delete(socket));socket.setEncoding('utf8');socket.write('220 localhost SMTP template QA\r\n');let buffer='',dataMode=false,to=[];
  socket.on('data',chunk=>{buffer+=chunk;while(buffer.length){
   if(dataMode){const end=buffer.indexOf('\r\n.\r\n');if(end<0)return;messages.push({to,raw:buffer.slice(0,end)});buffer=buffer.slice(end+5);to=[];dataMode=false;socket.write('250 accepted\r\n');continue;}
   const end=buffer.indexOf('\r\n');if(end<0)return;const line=buffer.slice(0,end);buffer=buffer.slice(end+2);
   if(/^(EHLO|HELO)/i.test(line))socket.write('250-localhost\r\n250-8BITMIME\r\n250 AUTH PLAIN\r\n');
   else if(/^AUTH PLAIN /i.test(line)){
    authAttempts++;
    const correct=Buffer.from(line.slice(11),'base64').toString()===['','qa-sender','loopback-auth-fixture'].join('\0');
    socket.write(authResponse || (correct ? '235 authenticated\r\n' : '535 invalid credentials\r\n'));
   }
   else if(/^MAIL FROM:/i.test(line))socket.write('250 OK\r\n');
   else if(/^RCPT TO:/i.test(line)){to.push(line.slice(8).trim());socket.write('250 OK\r\n');}
   else if(/^DATA$/i.test(line)){dataMode=true;socket.write('354 End with dot\r\n');}
   else if(/^QUIT$/i.test(line)){socket.end('221 Bye\r\n');return;}else socket.write('250 OK\r\n');
  }});socket.on('error',()=>{});
 });await new Promise(resolve=>smtp.listen(0,'127.0.0.1',resolve));
 Object.assign(process.env,{SMTP_HOST:'127.0.0.1',SMTP_PORT:String(smtp.address().port),SMTP_FROM:'Meridian QA <office@example.test>',SMTP_SECURE:'false',SMTP_USER:'qa-sender',SMTP_PASSWORD:'loopback-auth-fixture'});
 assert.equal((await database.notifications.testConnection()).ok,true);
 assert.equal(messages.length,0);
 pass('SMTP connection verification authenticates against the local SMTP listener without submitting an email');
 const users=await database.accounts.users(),executive=users.find(user=>user.role==='executive'&&user.executiveId==='exec-1'),assistant=users.find(user=>user.role==='assistant');
 const registration=await database.accounts.registerClient({name:'Template QA Client',email:'template-client@example.test',organization:'Synthetic QA',phone:'09171234567',password:'TemplateClientPass123!'}),client=registration.user;
 const date=new Date(Date.parse(today()+'T00:00:00Z')+14*86400000).toISOString().slice(0,10),nextDate=new Date(Date.parse(date+'T00:00:00Z')+86400000).toISOString().slice(0,10);
 const input={clientName:client.name,clientEmail:client.email,clientOrg:'Synthetic QA',clientPhone:'09171234567',purpose:'Professional template check <QA>',notes:'Internal notes must not appear in email',executiveId:'exec-1',date,startTime:'10:00',duration:30};
 const save=async data=>(await database.save(data,null,client.name,{user:client})).appointment;
 const action=async(a,kind,data={},user=executive)=>(await database.action(a.id,kind,{updatedAt:a.updatedAt,...data},user.name,{user})).appointment;
 let appointment=await save(input);appointment=await action(appointment,'approve');appointment=await action(appointment,'reschedule',{date:nextDate,startTime:'11:00',duration:45,reason:'Updated meeting schedule'},assistant);
 assert.equal(appointment.status,'pending');await database.notifications.tick();assert.equal(messages.length,12);
 const clientMail=messages.filter(message=>message.to.includes('<'+client.email+'>'));assert.equal(clientMail.length,3);
 const readable=clientMail.map(message=>message.raw.replace(/=\r\n/g,'')),confirmed=readable.find(raw=>raw.includes('Your appointment is confirmed')),firstRequest=readable.find(raw=>raw.includes('Your request has been received')&&raw.includes('10:00 AM')),movedRequest=readable.find(raw=>raw.includes('We received your request to change the schedule')&&raw.includes('11:00 AM'));
 assert.ok(confirmed);assert.ok(firstRequest);assert.ok(movedRequest);assert.ok(!firstRequest.includes('11:00 AM'));assert.ok(!confirmed.includes('11:00 AM'));
 for(const message of messages){assert.match(message.raw,/Content-Type: text\/plain/);assert.match(message.raw,/Content-Type: text\/html/);assert.match(message.raw,/Content-Type: image\/png/);assert.match(message.raw,/Content-ID: <meridian-mark@appointment.local>/);assert.ok(!message.raw.includes('Internal notes must not appear'));}
 assert.ok(!messages.some(message=>message.to.some(address=>/robert\.hargrove|victoria\.santos/.test(address))));
 for(const recipient of [client,executive,assistant,users.find(user=>user.role==='admin')])
  assert.equal(messages.filter(message=>message.to.includes('<'+recipient.email+'>')).length,3);
 pass('Real booking, approval and rescheduling preserve event-time details, owner/selected-executive routing and multipart email with embedded logo');
 await action(appointment,'cancel',{reason:'Client requested cancellation'},client);await database.notifications.tick();
 assert.ok(messages.filter(message=>message.to.includes('<'+client.email+'>')).at(-1).raw.replace(/=\r\n/g,'').includes('Your appointment has been cancelled'));
 let second=await save({...input,startTime:'14:00'});await action(second,'decline',{reason:'Executive unavailable'});await database.notifications.tick();
 const declined=messages.filter(message=>message.to.includes('<'+client.email+'>')).map(message=>message.raw.replace(/=\r\n/g,'')).find(raw=>raw.includes('Appointment request declined'));assert.ok(declined);assert.ok(declined.includes('Executive unavailable'));
 pass('Cancellation and Executive decline deliver distinct professional copy and the recorded reason to the Client');
 second=await save({...input,startTime:'15:00'});second=await action(second,'approve');await database.notifications.tick();
 await database.notifications.savePreferences(client,{confirmations:true,rescheduling:true,cancellations:true,reminders:true,conflicts:true});
 await database.notifications.savePreferences(executive,{confirmations:true,rescheduling:true,cancellations:true,reminders:true,conflicts:true});
 // Run the real cron entry point in fresh processes. A synthetic clock puts the
 // booking inside or outside the reminder window without waiting an hour.
 const runCron = async time => {
  const clock = 'data:text/javascript,'+encodeURIComponent(`Date.now = () => ${Date.parse(date+'T'+time+':00+08:00')};`);
  return (await promisify(execFile)(process.execPath,['--import',clock,fileURLToPath(new URL('../server/run-notifications.mjs',import.meta.url))],{timeout:30000})).stdout;
 };
 const before=messages.length;
 await runCron('13:59');
 assert.equal(messages.length,before);
 await Promise.all([runCron('14:05'),runCron('14:05')]);
 await runCron('14:06');
 const reminderMail=messages.slice(before);
 assert.deepEqual(reminderMail.map(message=>message.to[0]).sort(),[client,executive].map(user=>'<'+user.email+'>').sort());
 assert.ok(reminderMail.every(message=>message.raw.replace(/=\r\n/g,'').includes('Upcoming appointment reminder')));
 assert.equal(new Set(reminderMail.map(message=>message.raw.match(/^Message-ID: (.+)$/im)?.[1])).size,2);
 pass('The one-shot scheduler honors the reminder window and recipient preferences; overlapping and restarted runs deliver once per eligible recipient');

 // Simulate a temporary AUTH rejection in one cron process and recover in another.
 await save({...input,date:nextDate,startTime:'13:30'});
 const beforeAuth=authAttempts,beforeRecovery=messages.length;
 authResponse='454 temporarily unavailable\r\n';
 await runCron('14:07');
 authResponse=null;
 await runCron('14:07');
 assert.equal(authAttempts,beforeAuth+1);
 assert.equal(messages.length,beforeRecovery);
 const [deferred]=await admin.query("SELECT attempts FROM notification_outbox WHERE status='pending'");
 assert.equal(deferred.length,4);
 assert.ok(deferred.every(row=>row.attempts===0));
 await runCron('14:08');
 assert.equal(messages.length-beforeRecovery,4);
 await runCron('14:09');
 assert.equal(messages.length-beforeRecovery,4);
 pass('Fresh cron processes preserve SMTP backoff and resume queued delivery once without consuming message attempts');
 // Exercise older queued records without the new snapshot; never borrow current appointment details.
 await admin.query("INSERT INTO notifications (id,user_id,appointment_id,event_key,occurred_at,data) VALUES (?,?,?,?,?,?)",['NTF-legacy-template',client.id,second.id,'legacy-template',new Date().toISOString(),JSON.stringify({appointmentId:second.id,action:'updated',title:'Appointment updated',body:'Previously queued appointment summary'})]);
 await admin.query('INSERT INTO notification_outbox (id,recipient) VALUES (?,?)',['NTF-legacy-template',client.email]);await database.notifications.tick();
 assert.ok(messages.at(-1).raw.replace(/=\r\n/g,'').includes('Previously queued appointment summary'));assert.match(messages.at(-1).raw,/Content-Type: image\/png/);
 const states=(await admin.query('SELECT status FROM notification_outbox'))[0];assert.ok(states.every(row=>row.status==='sent'));
 pass('Legacy queued messages still send with the shared branded layout and logo; every captured delivery is marked Sent');
 await writeFile(new URL('confirmed.eml',output),clientMail.find(message=>message.raw.replace(/=\r\n/g,'').includes('Your appointment is confirmed')).raw);
 server=createServer(webHandler(database,fileURLToPath(new URL('../dist/',import.meta.url))));
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 const base='http://127.0.0.1:'+server.address().port;
 const post=(path,data)=>fetch(base+'/api/auth/'+path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)});
 browser=await chromium.launch({headless:true,channel:'chrome'});
 const context=await browser.newContext({viewport:{width:390,height:844}});
 let page=await context.newPage();
 const errors=[];
 page.on('pageerror',error=>errors.push(error.message));
 await page.goto(base);
 await page.getByRole('button',{name:'Forgot password?',exact:true}).click();
 await page.getByLabel('Client email').fill(client.email);
 const requested=page.waitForResponse(response=>response.url().endsWith('/api/auth/forgot-password'));
 await page.getByRole('button',{name:'Send reset link'}).click();
 const accepted=await requested;
 assert.equal(accepted.status(),202);
 const generic=await accepted.json();
 await expect(page.getByRole('status').filter({hasText:'If an eligible client account'})).toBeVisible();
 const resetMail=()=>messages.filter(message=>message.raw.includes('Subject: Reset your Meridian password'));
 await expect.poll(()=>resetMail().length).toBe(1);
 const raw=resetMail()[0].raw.replace(/=\r\n/g,'').replaceAll('=3D','=');
 assert.deepEqual(resetMail()[0].to,['<'+client.email+'>']);
 const link=raw.match(/http:\/\/127\.0\.0\.1:\d+\/#reset=[a-f0-9]{64}/)?.[0];
 assert.ok(link?.startsWith(base+'/#reset='));
 const token=link.split('=')[1];
 const [tokens]=await admin.query('SELECT token_hash FROM password_reset_tokens WHERE user_id=?',[client.id]);
 assert.equal(tokens.length,1);
 assert.equal(tokens[0].token_hash,createHash('sha256').update(token).digest('hex'));
 await admin.query('UPDATE password_reset_tokens SET expires_at=1 WHERE user_id=?',[client.id]);
 const password='UpdatedTemplateClient123!';
 assert.equal((await post('reset-password',{token,password})).status,400);
 await admin.query('UPDATE password_reset_tokens SET expires_at=? WHERE user_id=?',[Date.now()+60000,client.id]);
 const linkPage=await page.context().newPage();
 linkPage.on('pageerror',error=>errors.push(error.message));
 page=linkPage;
 await page.goto(link);
 await expect(page.getByRole('dialog',{name:'Choose a new password'})).toBeVisible();
 await page.getByLabel('New password',{exact:true}).fill(password);
 await page.getByLabel('Confirm new password',{exact:true}).fill(password+'Mismatch');
 await page.getByRole('button',{name:'Reset password',exact:true}).click();
 await expect(page.getByRole('alert')).toHaveText('Passwords do not match.');
 await page.getByLabel('Confirm new password',{exact:true}).fill(password);
 await page.getByRole('button',{name:'Reset password',exact:true}).click();
 await expect(page.getByRole('status').filter({hasText:'Password updated. Sign in'})).toBeVisible();
 assert.equal(new URL(page.url()).hash,'');
 assert.equal(await database.accounts.session(registration.token),null);
 assert.equal((await post('reset-password',{token,password})).status,400);
 assert.equal((await post('login',{email:client.email,password:'TemplateClientPass123!'})).status,401);
 await page.getByLabel('Email',{exact:true}).fill(client.email);
 await page.getByLabel('Password',{exact:true}).fill(password);
 await page.getByRole('button',{name:'Sign In',exact:true}).click();
 await expect(page.getByRole('heading',{name:/Good morning/})).toBeVisible();
 // These responses return before token cleanup finishes. Run them after the expiry fixture.
 for(const email of ['unknown@example.test',assistant.email]){
  const reply=await post('forgot-password',{email});
  assert.equal(reply.status,202);assert.deepEqual(await reply.json(),generic);
 }
 assert.deepEqual(errors,[]);
 pass('Forgot Password round trip through browser and local SMTP; generic responses, hashed and expiring single-use token, old session revoked');
 await writeFile(new URL('results.json',output),JSON.stringify({passed:true,checks,capturedMessages:messages.length,externalMessagesSent:0},null,2));
}finally{
 if(browser)await browser.close();
 if(server){server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
 for(const socket of sockets)socket.destroy();if(smtp)await new Promise(resolve=>smtp.close(resolve));if(database)await database.close();
 if(admin){try{if(created&&/^appointment_qa_[a-f0-9]{32}$/.test(name)&&name!==originalName)await admin.query('DROP DATABASE IF EXISTS '+mysql.escapeId(name));}finally{await admin.end();}}
}
