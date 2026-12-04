import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { randomBytes } from 'node:crypto';
import path from 'node:path';
import assert from 'node:assert/strict';

const origin='https://appointment.servease-portal.com';
const recipient='mcninay@gmail.com';
const root=path.resolve(import.meta.dirname,'..');
const tag='QA-SMTP-'+new Date().toISOString().replace(/\D/g,'').slice(0,14);
const output=path.join(root,'outputs',tag);
await mkdir(output,{recursive:true});
const evidence={tag,target:origin,recipient,startedUtc:new Date().toISOString(),status:'running',checks:{}};
const save=()=>writeFile(path.join(output,'email-evidence.json'),JSON.stringify(evidence,null,2));
await save();
console.log('QA email evidence: '+output+'\nRecipient: '+recipient+'\nTag: '+tag);
const request=async(session,method,url,body)=>{
 const response=await fetch(origin+url,{method,headers:{Origin:origin,...(body===undefined?{}:{'Content-Type':'application/json'}),...(session?.cookie?{Cookie:session.cookie}:{})},...(body===undefined?{}:{body:JSON.stringify(body)}),signal:AbortSignal.timeout(30000)});
 const data=await response.json();return{status:response.status,data,cookie:response.headers.get('set-cookie')?.split(';')[0]};
};
const must=async(...args)=>{const r=await request(...args);assert.ok(r.status<300,JSON.stringify({status:r.status,error:r.data.error}));return r;};
const privateText=await readFile(path.join(root,'../outputs/hostinger-6fd1696/production-account-fix/PRIVATE-Production-Logins.txt'),'utf8');
async function staff(name){const i=privateText.indexOf(name);const m=/^.*?Email:\s*([^\r\n]+)[\s\S]*?Password:\s*([^\r\n]+)/s.exec(privateText.slice(i));assert.ok(i>=0&&m);return must(null,'POST','/api/auth/login',{email:m[1].trim(),password:m[2].trim()});}
let admin,assistant,client,appointment,clientId;
const fixtureFile=path.join(root,'../outputs/hostinger-0ee4647/private-config/smtp-qa-account.json');
async function deliveryState(){
 const sent=(await must(admin,'GET','/api/admin/email-delivery?status=sent')).data;
 const failed=(await must(admin,'GET','/api/admin/email-delivery?status=failed')).data;
 const own=(await must(client,'GET','/api/notifications')).data.entries.filter(n=>n.appointmentId===appointment.id);
 return{smtp:sent.smtp,notices:own,sent:sent.entries.filter(e=>e.recipient.toLowerCase()===recipient&&own.some(n=>n.id===e.id)),failed:failed.entries.filter(e=>e.recipient.toLowerCase()===recipient&&own.some(n=>n.id===e.id))};
}
async function waitFor(actions,deadline){
 while(Date.now()<deadline){
  const current=await deliveryState();
  evidence.smtp=current.smtp;evidence.notifications=current.notices.map(n=>({id:n.id,action:n.action,timestamp:n.timestamp}));
  evidence.deliveries=current.sent.map(e=>({id:e.id,title:e.title,status:e.status,attempts:e.attempts,sentAt:e.sent_at}));
  evidence.failures=current.failed.map(e=>({id:e.id,status:e.status,attempts:e.attempts,error:e.last_error,nextAttempt:e.next_attempt}));
  evidence.lastCheckedUtc=new Date().toISOString();await save();
  if(actions.every(action=>current.notices.some(n=>n.action===action&&current.sent.some(e=>e.id===n.id))))return;
  if(current.smtp.retryAfter&&evidence.lastReportedRetry!==current.smtp.retryAfter){evidence.lastReportedRetry=current.smtp.retryAfter;console.log('Provider cooldown; next automatic SMTP attempt after '+current.smtp.retryAfter);}
  await new Promise(resolve=>setTimeout(resolve,15000));
 }
 throw Object.assign(new Error('SMTP delivery is still awaiting provider recovery; no inbox delivery is claimed.'),{code:'SMTP_DELIVERY_WAITING'});
}
try{
 const marker=(await must(null,'GET','/deployment.json')).data;assert.equal(marker.build,'0ee4647-smtp-queue-20261204');evidence.deployment=marker;
 admin=await staff('James Alderton');assistant=await staff('Sarah Mitchell');
 const policy=(await must(admin,'GET','/api/admin/email-delivery')).data;assert.equal(policy.deliveryPolicy.testRecipientsOnly,true);
 const state=(await must(admin,'GET','/api/state')).data;
 const existing=state.users.find(u=>u.email?.toLowerCase()===recipient);
 let credentials;
 if(existing){credentials=JSON.parse(await readFile(fixtureFile,'utf8'));assert.equal(existing.id,credentials.id);assert.ok(existing.name.startsWith('Cypress SMTP QA '));await must(admin,'PUT',`/api/users/${existing.id}/active`,{active:true});client=await must(null,'POST','/api/auth/login',credentials);clientId=existing.id;}
 else{credentials={name:'Cypress SMTP QA '+tag,email:recipient,password:'QaOnly!A9'+randomBytes(18).toString('base64url'),phone:'09123456789',organization:'QA Test Only'};const result=await must(null,'POST','/api/auth/register',credentials);clientId=result.data.user.id;client=result;await writeFile(fixtureFile,JSON.stringify({...credentials,id:clientId},null,2));}
 evidence.clientId=clientId;
 await must(client,'PUT','/api/notification-preferences',{confirmations:true,rescheduling:false,cancellations:true,reminders:true,conflicts:false});
 const now=new Date(Date.now()+8*3600000);const date=now.toISOString().slice(0,10);const start=Math.ceil((now.getUTCHours()*60+now.getUTCMinutes()+35)/15)*15;
 assert.ok(start+15<=1080,'The reminder fixture needs a remaining office-hours slot today.');
 const startTime=String(Math.floor(start/60)).padStart(2,'0')+':'+String(start%60).padStart(2,'0');
 let input;
 for(const executiveId of ['exec-1','exec-2','exec-3']){const value={clientName:credentials.name,clientOrg:'QA Test Only',clientEmail:recipient,clientPhone:'09123456789',purpose:tag,notes:'Authorized QA email verification only',date,startTime,duration:15,executiveId};if((await request(client,'POST','/api/availability',value)).status===200){input=value;break;}}
 assert.ok(input,'No safe reminder slot is available');
 appointment=(await must(client,'POST','/api/appointments',input)).data.appointment;assert.equal(appointment.clientUserId,clientId);evidence.appointment={id:appointment.id,date,startTime,duration:15};await save();
 const original={...appointment};appointment=(await must(admin,'POST',`/api/appointments/${appointment.id}/approve`,{updatedAt:appointment.updatedAt})).data.appointment;
 assert.equal(appointment.status,'confirmed');
 assert.equal((await request(client,'PUT',`/api/appointments/${appointment.id}`,{...original,purpose:tag+' stale edit'})).status,409);
 const second=(await staff('James Alderton'));const persisted=(await must(second,'GET','/api/state')).data.appointments.find(a=>a.id===appointment.id);assert.equal(persisted.purpose,tag);assert.equal(persisted.status,'confirmed');
 evidence.checks={realCredentials:true,independentSessionPersistence:true,multiUserState:true,staleWriteRejected:true,remindersEnabled:true};await save();
 const deadline=Date.now()+40*60000;
 await waitFor(['confirmed','reminder'],deadline);
 appointment=(await must(assistant,'POST',`/api/appointments/${appointment.id}/cancel`,{updatedAt:appointment.updatedAt,reason:'QA SMTP verification completed'})).data.appointment;
 await waitFor(['confirmed','reminder','cancelled'],deadline);
 evidence.status='smtp-accepted';evidence.checks.confirmationSmtpAccepted=true;evidence.checks.reminderSmtpAccepted=true;evidence.checks.cancellationSmtpAccepted=true;evidence.inboxVerified=false;
 console.log('Confirmation, reminder and cancellation were accepted by SMTP. Inbox evidence is still required.');
}catch(error){evidence.status=error.code==='SMTP_DELIVERY_WAITING'?'waiting':'blocked';evidence.error=error.message;console.log(evidence.status+': '+error.message);process.exitCode=1;}
finally{
 if(appointment&&appointment.status!=='cancelled'&&assistant){try{appointment=(await must(assistant,'POST',`/api/appointments/${appointment.id}/cancel`,{updatedAt:appointment.updatedAt,reason:'QA SMTP test cleanup'})).data.appointment;}catch(error){evidence.cleanupError=error.message;}}
 if(clientId&&admin)try{await must(admin,'PUT',`/api/users/${clientId}/active`,{active:false});evidence.qaClientInactive=true;}catch(error){evidence.cleanupError=error.message;}
 evidence.completedUtc=new Date().toISOString();await save();
}
