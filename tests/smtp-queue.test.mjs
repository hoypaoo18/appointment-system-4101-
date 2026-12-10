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
  let now=fixtureTime+=3600000;
  Date.now=()=>now;
  const rows=[0,1].map(i=>({id:'notice-'+i,user_id:'user-'+i,recipient:i?'other@example.test':'recipient@example.test',appointment_id:'appointment',attempts:0,status:'pending',data:JSON.stringify({action:'confirmed',title:'QA',body:'Synthetic notification'})}));
  const sent=[],claimed=[],outcomes=[],optionsSeen=[];let closed=0,attempts=0;
  let authFailure=options.authFailure;
  const checkAuth=()=>{if(authFailure)throw Object.assign(new Error('private provider details'),{code:'EAUTH',responseCode:authFailure,command:'AUTH PLAIN'});};
  nodemailer.createTransport=config=>{
    optionsSeen.push(config);
    return {
      close:()=>closed++,
      verify:async()=>checkAuth(),
      sendMail:async message=>{
        attempts++;
        checkAuth();
        if(options.rejectRecipient===message.to)throw Object.assign(new Error('private recipient details'),{code:'EENVELOPE',responseCode:550,command:'RCPT TO'});
        sent.push(message.to);
      },
    };
  };
  const query=async(sql,params=[])=>{
    if(sql.startsWith('SELECT data FROM appointments WHERE status'))return[];
    if(sql.startsWith('SELECT o.*,n.data')){if(options.allowed)assert.deepEqual(params.slice(1),['recipient@example.test']);return rows.filter(r=>r.status==='pending');}
    if(sql.includes("SET status='sending'")){const row=rows.find(r=>r.id===params[1]);row.status='sending';row.attempts++;claimed.push(row.id);return{affectedRows:1};}
    if(sql.startsWith('SELECT active,role,executive_id,email'))return[{active:1,role:'admin',email:rows.find(r=>r.user_id===params[0]).recipient}];
    if(sql.startsWith('SELECT data FROM notification_preferences'))return[];
    if(sql.includes("SET status='sent'")){const row=rows.find(r=>r.id===params[1]);row.status='sent';return{affectedRows:1};}
    if(sql.includes("SET status='uncertain'"))return{affectedRows:0};
    if(sql.includes('attempts=attempts-1')){const row=rows.find(r=>r.id===params[1]);row.status='pending';row.attempts--;row.lastError=params[0];return{affectedRows:1};}
    if(sql.includes('SET status=?')){const row=rows.find(r=>r.id===params[3]);row.status=params[0];outcomes.push(params);return{affectedRows:1};}
    throw Error('Unexpected operation: '+sql);
  };
  const store=notificationStore(query,async f=>f());
  try{await fn({store,rows,sent,claimed,outcomes,optionsSeen,advance:ms=>{now+=ms;},recover:()=>{authFailure=0;},get attempts(){return attempts;},get closed(){return closed;}});}
  finally{store.close();nodemailer.createTransport=originalTransport;Date.now=originalNow;for(const[k,v]of Object.entries(old))v===undefined?delete process.env[k]:process.env[k]=v;}
}

test('Notifications reuse one pooled transport for multiple messages and close it on shutdown',async()=>{
  await fixture({},async f=>{await f.store.tick();await f.store.tick();assert.deepEqual(f.sent,['recipient@example.test','other@example.test']);assert.equal(f.optionsSeen.length,1);assert.equal(f.optionsSeen[0].pool,true);assert.equal(f.optionsSeen[0].maxConnections,1);assert.equal(f.optionsSeen[0].maxRequeues,0);f.store.close();assert.equal(f.closed,1);});
});
test('Temporary SMTP authentication failure defers the queue with backoff and sends automatically on recovery',async()=>{
  await fixture({authFailure:454},async f=>{
    await f.store.tick();
    await f.store.tick();
    assert.equal(f.attempts,1);
    assert.deepEqual(f.claimed,['notice-0']);
    assert.ok(f.rows.every(row=>row.status==='pending'&&row.attempts===0));
    assert.equal(Date.parse(smtpRetryState().retryAfter)-Date.now(),60_000);
    assert.match(f.rows[0].lastError,/SMTP_TEMP_AUTH/);
    assert.ok(!f.rows[0].lastError.includes('private'));
    await assert.rejects(verifySmtp(),e=>e.code==='SMTP_AUTH_PAUSED');
    assert.equal(f.optionsSeen.length,1);
    f.advance(60_000);
    await f.store.tick();
    assert.equal(Date.parse(smtpRetryState().retryAfter)-Date.now(),120_000);
    f.recover();
    f.advance(120_000);
    await f.store.tick();
    assert.deepEqual(f.sent,['recipient@example.test','other@example.test']);
    assert.ok(f.rows.every(row=>row.status==='sent'&&row.attempts===1));
    assert.equal(smtpRetryState().retryAfter,null);
  });
});
test('Admin connection test can resume delivery early when previously rejected credentials now work',async()=>{
  await fixture({authFailure:535},async f=>{
    await f.store.tick();
    assert.equal(smtpRetryState().reason,'credentials');
    assert.equal(Date.parse(smtpRetryState().retryAfter)-Date.now(),5*60_000);
    await assert.rejects(verifySmtp(),e=>e.code==='SMTP_AUTH_PAUSED');
    f.advance(60_000);
    await assert.rejects(verifySmtp(),/SMTP authentication rejected/);
    assert.equal(smtpRetryState().reason,'credentials');
    assert.equal(Date.parse(smtpRetryState().retryAfter)-Date.now(),10*60_000);
    f.recover();
    f.advance(60_000);
    assert.equal((await verifySmtp()).ok,true);
    assert.equal(smtpRetryState().retryAfter,null);
    assert.deepEqual(f.sent,[]);
    await f.store.tick();
    assert.deepEqual(f.sent,['recipient@example.test','other@example.test']);
  });
});
test('A rejected recipient does not pause delivery to the other recipients',async()=>{
  await fixture({rejectRecipient:'recipient@example.test'},async f=>{
    await f.store.tick();
    assert.match(f.outcomes[0][1],/EENVELOPE/);
    assert.equal(smtpRetryState().retryAfter,null);
    assert.deepEqual(f.sent,['other@example.test']);
  });
});
test('QA recipient restriction sends only permitted mail and leaves unrelated queue entries untouched',async()=>{
  await fixture({allowed:'recipient@example.test'},async f=>{await f.store.tick();assert.deepEqual(f.sent,['recipient@example.test']);assert.deepEqual(f.claimed,['notice-0']);assert.equal(f.rows[1].status,'pending');});
});
