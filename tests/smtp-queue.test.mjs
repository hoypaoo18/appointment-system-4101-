import test from 'node:test';
import assert from 'node:assert/strict';
import nodemailer from 'nodemailer';
import { notificationStore } from '../server/notifications.mjs';
import { verifySmtp, smtpRetryState } from '../server/mail.mjs';
let fixtureTime=1000000000000;

async function fixture(options, fn) {
  const keys=['SMTP_HOST','SMTP_FROM','SMTP_USER','SMTP_PASSWORD','SMTP_PORT','SMTP_SECURE','SMTP_ALLOWED_RECIPIENTS'];
  const old=Object.fromEntries(keys.map(k=>[k,process.env[k]]));
  const originalTransport=nodemailer.createTransport,originalNow=Date.now;
  for(const key of keys)delete process.env[key];
  process.env.SMTP_HOST='127.0.0.1';process.env.SMTP_FROM='qa@example.test';
  if(options.allowed)process.env.SMTP_ALLOWED_RECIPIENTS=options.allowed;
  const now=fixtureTime+=3600000;
  Date.now=()=>now;
  const rows=[0,1].map(i=>({id:'notice-'+i,user_id:'user-'+i,recipient:i?'other@example.test':'recipient@example.test',appointment_id:'appointment',attempts:0,status:'pending',data:JSON.stringify({action:'confirmed',title:'QA',body:'Synthetic notification'})}));
  const sent=[],claimed=[],outcomes=[],optionsSeen=[];let closed=0,attempts=0;
  nodemailer.createTransport=config=>{optionsSeen.push(config);return{close:()=>closed++,sendMail:async message=>{attempts++;if(options.authFailure)throw Object.assign(new Error('private provider details'),{code:'EAUTH',responseCode:454,command:'AUTH PLAIN'});sent.push(message.to);return{};}};};
  const query=async(sql,params=[])=>{
    if(sql.startsWith('SELECT data FROM appointments WHERE status'))return[];
    if(sql.startsWith('SELECT o.*,n.data')){if(options.allowed)assert.deepEqual(params.slice(1),['recipient@example.test']);return rows.filter(r=>r.status==='pending');}
    if(sql.includes("SET status='sending'")){const row=rows.find(r=>r.id===params[1]);row.status='sending';claimed.push(row.id);return{affectedRows:1};}
    if(sql.startsWith('SELECT active,role,executive_id,email'))return[{active:1,role:'admin',email:rows.find(r=>r.user_id===params[0]).recipient}];
    if(sql.startsWith('SELECT data FROM notification_preferences'))return[];
    if(sql.includes("SET status='sent'")){const row=rows.find(r=>r.id===params[1]);row.status='sent';return{affectedRows:1};}
    if(sql.includes("SET status='uncertain'"))return{affectedRows:0};
    if(sql.includes('SET status=?')){const row=rows.find(r=>r.id===params[3]);row.status=params[0];outcomes.push(params);return{affectedRows:1};}
    throw Error('Unexpected operation: '+sql);
  };
  const store=notificationStore(query,async f=>f());
  try{await fn({store,rows,sent,claimed,outcomes,optionsSeen,get attempts(){return attempts;},get closed(){return closed;}});}
  finally{store.close();nodemailer.createTransport=originalTransport;Date.now=originalNow;for(const[k,v]of Object.entries(old))v===undefined?delete process.env[k]:process.env[k]=v;}
}

test('Notifications reuse one pooled transport for multiple messages and close it on shutdown',async()=>{
  await fixture({},async f=>{await f.store.tick();await f.store.tick();assert.deepEqual(f.sent,['recipient@example.test','other@example.test']);assert.equal(f.optionsSeen.length,1);assert.equal(f.optionsSeen[0].pool,true);assert.equal(f.optionsSeen[0].maxConnections,1);assert.equal(f.optionsSeen[0].maxRequeues,0);f.store.close();assert.equal(f.closed,1);});
});
test('Provider authentication throttling stops the batch and subsequent worker and connection-test attempts',async()=>{
  await fixture({authFailure:true},async f=>{await f.store.tick();await f.store.tick();assert.equal(f.attempts,1);assert.deepEqual(f.claimed,['notice-0']);assert.equal(f.rows[1].status,'pending');assert.ok(smtpRetryState().retryAfter);assert.match(f.outcomes[0][1],/SMTP_TEMP_AUTH/);assert.ok(!f.outcomes[0][1].includes('private'));await assert.rejects(verifySmtp(),e=>e.code==='SMTP_AUTH_PAUSED');assert.equal(f.optionsSeen.length,1);});
});
test('QA recipient restriction sends only permitted mail and leaves unrelated queue entries untouched',async()=>{
  await fixture({allowed:'recipient@example.test'},async f=>{await f.store.tick();assert.deepEqual(f.sent,['recipient@example.test']);assert.deepEqual(f.claimed,['notice-0']);assert.equal(f.rows[1].status,'pending');});
});
