import assert from 'node:assert/strict';
import {createHash,randomUUID} from 'node:crypto';
import {createServer} from 'node:http';
import {fileURLToPath} from 'node:url';
import {execFile,fork} from 'node:child_process';
import {once} from 'node:events';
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
let admin,database,smtp,server,negativeServer,browser,created=false;
let resetWorker;
let authAttempts=0, authResponse=null;
let rejectResetRecipient;
async function stopResetWorker() {
 if(!resetWorker || resetWorker.exitCode!==null || resetWorker.signalCode!==null)return;
 const exit=once(resetWorker,'exit');
 resetWorker.kill();
 await exit;
}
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
   else if(/^RCPT TO:/i.test(line)){
    const recipient=line.slice(8).trim();
    if(recipient===rejectResetRecipient)socket.write('550 recipient rejected\r\n');
    else{to.push(recipient);socket.write('250 OK\r\n');}
   }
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
 await page.getByLabel('Email address').fill(client.email);
 const requested=page.waitForResponse(response=>response.url().endsWith('/api/auth/forgot-password'));
 await page.getByRole('button',{name:'Send reset link'}).click();
 const accepted=await requested;
 assert.equal(accepted.status(),202);
 const generic=await accepted.json();
 await expect(page.getByRole('status').filter({hasText:'If an eligible account'})).toBeVisible();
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
 assert.deepEqual(errors,[]);
 pass('Client reset works through the browser and local SMTP, including expired links, password confirmation and session revocation');

 const staffFixtures=[
  { label:'Admin', role:'admin', email:'qa-admin@example.test' },
  { label:'Executive', role:'executive', email:'qa-executive@example.test', executiveId:'exec-1' },
  { label:'Executive Assistant', role:'assistant', email:'qa-assistant@example.test' },
  { label:'Secretary', role:'assistant', email:'qa-secretary@example.test' },
 ];
 const oldPassword='QaOriginalStaffPassword123!', newPassword='QaUpdatedStaffPassword123!';
 const mailFor=email=>resetMail().filter(message=>message.to.includes('<'+email+'>'));
 const linkFor=email=>{
  const decoded=mailFor(email).at(-1).raw.replace(/=\r?\n/g,'').replaceAll('=3D','=');
  const match=decoded.match(/http:\/\/127\.0\.0\.1:\d+\/#reset=[a-f0-9]{64}/)?.[0];
  assert.ok(match?.startsWith(base+'/#reset='));
  return match.split('=')[1];
 };
 for(const staff of staffFixtures){
  const id=await database.accounts.provision({ ...staff,name:'QA '+staff.label,password:oldPassword });
  const session=await database.accounts.login(staff.email,oldPassword);
  const reply=await post('forgot-password',{email:' '+staff.email.toUpperCase()+' '});
  assert.equal(reply.status,202);
  assert.deepEqual(await reply.json(),generic);
  await expect.poll(()=>mailFor(staff.email).length).toBe(1);
  const token=linkFor(staff.email);
  const [[stored]]=await admin.query('SELECT token_hash,expires_at FROM password_reset_tokens WHERE user_id=?',[id]);
  assert.equal(stored.token_hash,createHash('sha256').update(token).digest('hex'));
  assert.ok(Number(stored.expires_at)>Date.now() && Number(stored.expires_at)<=Date.now()+30*60000);
  const [[before]]=await admin.query('SELECT password_hash FROM users WHERE id=?',[id]);
  const requests=await Promise.all([post('reset-password',{token,password:newPassword}),post('reset-password',{token,password:newPassword})]);
  assert.deepEqual(requests.map(response=>response.status).sort(),[200,400]);
  const [[after]]=await admin.query('SELECT password_hash FROM users WHERE id=?',[id]);
  assert.match(after.password_hash,/^scrypt:/);
  assert.notEqual(after.password_hash,before.password_hash);
  assert.equal(await database.accounts.session(session.token),null);
  assert.equal((await post('login',{email:staff.email,password:oldPassword})).status,401);
  const login=await post('login',{email:staff.email,password:newPassword});
  assert.equal(login.status,200);
  const identity=(await login.json()).user;
  assert.equal(identity.role,staff.role);
  if(staff.executiveId)assert.equal(identity.executiveId,staff.executiveId);
  pass(staff.label+' received a reset link in local SMTP, reset exactly once and signed in with the same permissions');
 }
 assert.equal((await post('forgot-password',{email:'unknown@example.test'})).status,429);
 assert.equal((await post('reset-password',{token:'a'.repeat(64),password:newPassword})).status,400);
 assert.equal((await post('reset-password',{token:'invalid-token',password:newPassword})).status,400);
 pass('Public reset blocks malformed and unknown tokens and enforces the request limit per IP');

 // Use a fresh handler for negative tests so the preceding IP limit stays tested.
 negativeServer=createServer(webHandler(database));
 await new Promise(resolve=>negativeServer.listen(0,'127.0.0.1',resolve));
 const negativeBase='http://127.0.0.1:'+negativeServer.address().port;
 const requestReset=async (email,expected=202)=>{
  const reply=await fetch(negativeBase+'/api/auth/forgot-password',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email})});
  assert.equal(reply.status,expected);
  if(expected===202)assert.deepEqual(await reply.json(),generic);
 };
 const resetAdmin=staffFixtures[0];
 const [[resetAccount]]=await admin.query('SELECT id FROM users WHERE email=?',[resetAdmin.email]);
 rejectResetRecipient='<'+resetAdmin.email+'>';
 await requestReset(resetAdmin.email);
 await expect.poll(async()=>{
  const [[failure]]=await admin.query("SELECT COUNT(*) AS count FROM audit_logs WHERE action='auth.password_reset_delivery_failed' AND entity_id=?",[resetAccount.id]);
  return Number(failure.count);
 }).toBe(1);
 const [undelivered]=await admin.query('SELECT token_hash FROM password_reset_tokens WHERE user_id=?',[resetAccount.id]);
 assert.equal(undelivered.length,0);
 assert.equal(mailFor(resetAdmin.email).length,1);
 rejectResetRecipient=undefined;
 await requestReset(resetAdmin.email);
 await expect.poll(()=>mailFor(resetAdmin.email).length).toBe(2);
 await requestReset(' '+resetAdmin.email.toUpperCase()+' ');
 await requestReset(resetAdmin.email);
 await requestReset('unknown@example.test');
 await requestReset(assistant.email,429);
 assert.equal(mailFor(resetAdmin.email).length,2);
 assert.equal(mailFor('unknown@example.test').length,0);
 assert.equal(await database.accounts.issuePasswordReset(assistant.email),null);
 const disabledEmail='qa-inactive@example.test';
 const inactiveId=await database.accounts.provision({name:'QA Inactive',email:disabledEmail,password:oldPassword,role:'assistant'});
 await database.accounts.setActive(inactiveId,false,resetAccount.id);
 assert.equal(await database.accounts.issuePasswordReset(disabledEmail),null);
 pass('SMTP rejection clears the undelivered link and a fresh request works; seeded demo and inactive accounts cannot obtain links');

 const productionOrigin='https://appointments.qa.example.test';
 const restartEmail='qa-restart-admin@example.test';
 await database.accounts.provision({name:'QA Restart Admin',email:restartEmail,password:oldPassword,role:'admin'});
 const startResetWorker=async()=>{
  resetWorker=fork(fileURLToPath(new URL('./fixtures/reset-server.mjs',import.meta.url)),{
   env:{...process.env,PUBLIC_ORIGIN:productionOrigin},
  });
  const [port]=await once(resetWorker,'message',{signal:AbortSignal.timeout(10000)});
  return 'http://127.0.0.1:'+port;
 };
 let workerOrigin=await startResetWorker();
 const productionPost=(path,data,origin=productionOrigin)=>fetch(workerOrigin+'/api/auth/'+path,{
  method:'POST',headers:{Origin:origin,'Content-Type':'application/json'},body:JSON.stringify(data),
 });
 assert.equal((await productionPost('forgot-password',{email:restartEmail},'http://localhost:5173')).status,403);
 const productionRequest=await productionPost('forgot-password',{email:restartEmail});
 assert.equal(productionRequest.status,202);
 assert.deepEqual(await productionRequest.json(),generic);
 await expect.poll(()=>mailFor(restartEmail).length).toBe(1);
 const message=mailFor(restartEmail)[0].raw.replace(/=\r?\n/g,'').replaceAll('=3D','=');
 const resetLink=message.match(/https:\/\/[^\s]+\/#reset=[a-f0-9]{64}/)?.[0];
 assert.ok(resetLink?.startsWith(productionOrigin+'/#reset='));
 assert.doesNotMatch(message,/https?:\/\/(?:localhost|127\.0\.0\.1)/);
 const previousPid=resetWorker.pid;
 await stopResetWorker();
 workerOrigin=await startResetWorker();
 assert.notEqual(resetWorker.pid,previousPid);
 const tokenAfterRestart=new URLSearchParams(new URL(resetLink).hash.slice(1)).get('reset');
 assert.equal((await productionPost('reset-password',{token:tokenAfterRestart,password:newPassword})).status,200);
 assert.equal((await productionPost('reset-password',{token:tokenAfterRestart,password:newPassword})).status,400);
 assert.equal((await productionPost('login',{email:restartEmail,password:oldPassword})).status,401);
 const productionLogin=await productionPost('login',{email:restartEmail,password:newPassword});
 assert.equal(productionLogin.status,200);
 assert.equal((await productionLogin.json()).user.role,'admin');
 assert.match(productionLogin.headers.get('set-cookie'),/; Secure(?:;|$)/);
 pass('Production-mode SMTP captured a public HTTPS reset link; a fresh app process redeemed it once and the new password produced a Secure session cookie');
 await writeFile(new URL('results.json',output),JSON.stringify({passed:true,checks,capturedMessages:messages.length,externalMessagesSent:0},null,2));
}finally{
 await stopResetWorker();
 if(browser)await browser.close();
 if(negativeServer){negativeServer.closeAllConnections();await new Promise(resolve=>negativeServer.close(resolve));}
 if(server){server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
 for(const socket of sockets)socket.destroy();if(smtp)await new Promise(resolve=>smtp.close(resolve));if(database)await database.close();
 if(admin){try{if(created&&/^appointment_qa_[a-f0-9]{32}$/.test(name)&&name!==originalName)await admin.query('DROP DATABASE IF EXISTS '+mysql.escapeId(name));}finally{await admin.end();}}
}
