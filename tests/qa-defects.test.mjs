import test from 'node:test';
import assert from 'node:assert/strict';
import {requestJson,advanceSessionEpoch,ApiError} from '../src/app/api.ts';
import {sameBookingValue} from '../shared/booking-values.mjs';
import {schedulingStore,scheduleDefaults} from '../server/scheduling.mjs';
import {accountStore,hashPassword,DEMO_PASSWORD} from '../server/accounts.mjs';
import {apiHandler} from '../server/api.mjs';
import {Readable} from 'node:stream';

test('R01: successful responses and delayed JSON bodies from an old session are discarded',async()=>{
 const original=globalThis.fetch;let release;
 try{
  globalThis.fetch=()=>new Promise(resolve=>release=resolve);
  const pending=requestJson('/api/auth/profile',{method:'PUT'});advanceSessionEpoch();
  release({status:200,ok:true,json:async()=>({user:{id:'previous'}})});
  await assert.rejects(pending,{name:'AbortError'});
  globalThis.fetch=async()=>({status:200,ok:true,json:()=>new Promise(resolve=>release=resolve)});
  const body=requestJson('/api/auth/profile',{method:'PUT'});await Promise.resolve();advanceSessionEpoch();release({user:{id:'previous'}});
  await assert.rejects(body,{name:'AbortError'});
 }finally{globalThis.fetch=original;}
});

test('R04: all account/settings paths have bounded requests, uncertain writes and no automatic replay',async()=>{
 const original=globalThis.fetch;
 try{
  for(const [path,method]of [['auth/login','POST'],['auth/register','POST'],['auth/profile','PUT'],['auth/password','POST'],['auth/logout','POST'],['preferences','PUT'],['auth/config','GET'],['audit-logs','GET']]){
   let calls=0;globalThis.fetch=(_url,init)=>{calls++;return new Promise((_,reject)=>init.signal.addEventListener('abort',()=>reject(new DOMException('aborted','AbortError'))));};
   await assert.rejects(requestJson('/api/'+path,{method},{timeoutMs:5}),error=>error instanceof ApiError&&error.uncertain===(method!=='GET'));
   assert.equal(calls,1,path);
  }
 }finally{globalThis.fetch=original;}
});

test('R02: availability revision rejects missing/stale versions and serializes two concurrent editors',async()=>{
 let stored=null,writes=0,audits=0,tail=Promise.resolve();
 const query=async(sql,params=[])=>{
  if(sql.startsWith('SELECT data FROM executive_schedules'))return stored?[{data:JSON.stringify(stored)}]:[];
  if(sql.startsWith('SELECT id FROM executives'))return [{id:'exec-1'}];
  if(sql.startsWith('SELECT data FROM appointments'))return [];
  if(sql.startsWith('INSERT INTO executive_schedules')){stored=JSON.parse(params[1]);writes++;return [];}
  throw Error(sql);
 };
 const transaction=fn=>{const result=tail.then(fn);tail=result.catch(()=>{});return result;};
 const store=schedulingStore(query,transaction,{record:async()=>audits++}),user={role:'admin'};
 const initial=await store.get('exec-1');assert.equal(initial.revision,0);
 await assert.rejects(store.save('exec-1',scheduleDefaults,user,{}),{status:409});assert.equal(writes,0);
 const results=await Promise.allSettled([store.save('exec-1',{...initial,bufferMinutes:15},user,{}),store.save('exec-1',{...initial,bufferMinutes:30},user,{})]);
 assert.equal(results[0].status,'fulfilled');assert.equal(results[1].reason.status,409);assert.equal(stored.bufferMinutes,15);assert.equal(stored.revision,1);assert.equal(writes,1);assert.equal(audits,1);
 const next=await store.save('exec-1',{...await store.get('exec-1'),bufferMinutes:30},user,{});assert.equal(next.revision,2);
 await assert.rejects(store.save('exec-1',next,{role:'executive',executiveId:'exec-2'},{}),{status:403});
});

test('R03: reserved password rejected for every role before update/session revocation; unique staff password works in production',async()=>{
 const original=process.env.NODE_ENV;process.env.NODE_ENV='production';
 let updates=0,revocations=0;
 const row={id:'staff',name:'QA Staff',email:'staff@example.test',role:'assistant',active:1,is_demo:0,password_hash:await hashPassword('UniqueOriginalPass123!')};
 const query=async(sql,params=[])=>{
  if(sql.startsWith('SELECT * FROM users'))return [{...row}];
  if(sql.startsWith('UPDATE users SET password_hash')){row.password_hash=params[0];updates++;return [];}
  if(sql==='DELETE FROM sessions WHERE user_id = ?'){revocations++;return [];}
  if(sql.startsWith('INSERT INTO sessions')||sql.startsWith('DELETE FROM sessions WHERE expires_at'))return [];
  throw Error(sql);
 };
 const store=accountStore(query,fn=>fn(),{record:async()=>{}});
 try{
  for(const role of ['client','assistant','executive','admin']){row.role=role;await assert.rejects(store.changePassword(row.id,'UniqueOriginalPass123!',DEMO_PASSWORD),{status:400});}
  assert.equal(updates,0);assert.equal(revocations,0);
  row.role='assistant';await store.changePassword(row.id,'UniqueOriginalPass123!','UniqueNewStaffPass123!');
  assert.equal(updates,1);assert.equal(revocations,1);assert.equal((await store.login(row.email,'UniqueNewStaffPass123!')).user.id,row.id);
 }finally{original===undefined?delete process.env.NODE_ENV:process.env.NODE_ENV=original;}
});

test('R05: interrupted booking recovery uses server normalization without changing notes or duration',()=>{
 for(const field of ['clientName','clientOrg','clientEmail','clientPhone','purpose','executiveId','date','startTime'])assert.equal(sameBookingValue(field,'value','  value  '),true,field);
 assert.equal(sameBookingValue('notes','  notes  ','  notes  '),true);
 assert.equal(sameBookingValue('notes','notes','  notes  '),false);
 assert.equal(sameBookingValue('purpose','different',' value '),false);
 assert.equal(sameBookingValue('duration',30,'30'),false);
});

const loginRequest=async(handler,email,password='wrong')=>{
 const req=Readable.from([JSON.stringify({email,password})]);Object.assign(req,{url:'/api/auth/login',method:'POST',headers:{'content-type':'application/json'},socket:{remoteAddress:'127.0.0.1'}});
 let status,body;const res={setHeader(){},writeHead(value){status=value;},end(value){body=JSON.parse(value);}};
 await handler(req,res);return {status,body};
};
test('R09: failed login budgets are normalized account + IP scoped and reserve concurrent attempts',async()=>{
 let calls=0,release,hold=false;const gate=new Promise(resolve=>release=resolve);
 const handler=apiHandler({accounts:{login:async(email,password)=>{calls++;if(hold)await gate;if(password!=='correct')throw Object.assign(Error('Invalid credentials'),{status:401});return {token:'a'.repeat(64),user:{email}};}},audit:{record:async()=>{}}});
 for(let i=0;i<10;i++)assert.equal((await loginRequest(handler,' A@example.test ')).status,401);
 assert.equal((await loginRequest(handler,'a@EXAMPLE.test')).status,429);
 assert.equal((await loginRequest(handler,'b@example.test','correct')).status,200);
 hold=true;const concurrent=Array.from({length:10},()=>loginRequest(handler,'c@example.test'));await new Promise(resolve=>setImmediate(resolve));
 assert.equal((await loginRequest(handler,'c@example.test')).status,429);release();await Promise.all(concurrent);
 assert.equal(calls,21);
});
