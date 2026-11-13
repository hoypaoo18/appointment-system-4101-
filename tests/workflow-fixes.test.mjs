import test from 'node:test';
import assert from 'node:assert/strict';
import { appointmentStartTime,isUpcomingAppointment,compareAppointmentStarts,canApproveAppointment } from '../shared/appointment-rules.mjs';
import { formatBusinessTimestamp,formatBusinessDate } from '../shared/date-time.mjs';
import { creationRequest } from '../server/creation-request.mjs';
import { ApiError,requestJson,advanceSessionEpoch } from '../src/app/api.ts';

test('Upcoming counters and lists include later today, exclude started/closed/invalid meetings and sort nearest first',()=>{
  const now=Date.parse('2030-01-08T10:00:00+08:00');
  const meeting=(id,startTime,status='pending',date='2030-01-08')=>({id,date,startTime,status});
  const records=[meeting('tomorrow','08:00','confirmed','2030-01-09'),meeting('later','16:00'),meeting('now','10:00'),meeting('started','09:30','rescheduled'),meeting('next','10:01'),meeting('closed','10:30','cancelled'),meeting('done','11:00','completed'),meeting('invalid','25:00')];
  assert.deepEqual(records.filter(row=>isUpcomingAppointment(row,now)).sort(compareAppointmentStarts).map(row=>row.id),['next','later','tomorrow']);
  assert.equal(appointmentStartTime(records[2]),now);
});
test('Approvals are permitted strictly before the scheduled Manila start and only while Pending',()=>{
  const appointment={date:'2030-01-08',startTime:'10:00',status:'pending'},start=appointmentStartTime(appointment);
  assert.equal(canApproveAppointment(appointment,start-1),true);
  for(const now of [start,start+1,start+86400000])assert.equal(canApproveAppointment(appointment,now),false);
  for(const status of ['confirmed','cancelled','completed'])assert.equal(canApproveAppointment({...appointment,status},start-1),false);
});
test('Shared timestamp formatting always uses Manila and handles invalid values and date-only fields',()=>{
  const expected=new Intl.DateTimeFormat('en-US',{year:'numeric',month:'short',day:'numeric',hour:'numeric',minute:'2-digit',timeZone:'Asia/Manila'}).format(new Date('2030-01-07T16:30:00Z'));
  assert.equal(formatBusinessTimestamp('2030-01-07T16:30:00Z'),expected);
  assert.match(formatBusinessDate('2030-01-08'),/Jan 8, 2030/);
  assert.equal(formatBusinessTimestamp('invalid'),'Not available');assert.equal(formatBusinessTimestamp(null),'Not available');
});
test('Booking retry identity is stable, user scoped and detects changed payloads without trusting a submitted appointment ID',()=>{
  const input={requestKey:'12345678-1234-1234-1234-123456789abc',purpose:'Original',duration:30};
  const original=creationRequest(input,{id:'client-1'});
  assert.deepEqual(creationRequest({...input,id:'forged',createdAt:'different'},{id:'client-1'}),original);
  assert.notEqual(creationRequest(input,{id:'client-2'}).id,original.id);
  assert.notEqual(creationRequest({...input,purpose:'Changed'},{id:'client-1'}).hash,original.hash);
  assert.throws(()=>creationRequest({...input,requestKey:'invalid'},{id:'client-1'}),{status:400});
});
test('Request timeouts cover body parsing, release stalled operations, distinguish uncertain writes, and never replay mutations',async()=>{
  const original=globalThis.fetch;let calls=0;
  try{
    globalThis.fetch=async(_url,init)=>{calls++;return new Promise((_,reject)=>init.signal.addEventListener('abort',()=>reject(new DOMException('aborted','AbortError'))));};
    await assert.rejects(requestJson('/api/appointments',{method:'POST'},{timeoutMs:15}),error=>error instanceof ApiError&&error.uncertain&&/too long/.test(error.message));
    assert.equal(calls,1);
    await assert.rejects(requestJson('/api/availability',{method:'POST'},{timeoutMs:15}),error=>!error.uncertain);
    globalThis.fetch=async(_url,init)=>({status:200,ok:true,json:()=>new Promise((_,reject)=>init.signal.addEventListener('abort',()=>reject(Error('body interrupted'))))});
    await assert.rejects(requestJson('/api/appointments/a/approve',{method:'POST'},{timeoutMs:15}),error=>error.uncertain);
    globalThis.fetch=async()=>({status:409,ok:false,json:async()=>({error:'Refresh this record'})});
    await assert.rejects(requestJson('/api/appointments/a/approve',{method:'POST'}),error=>error.status===409&&!error.uncertain);
  }finally{globalThis.fetch=original;}
});
test('A response from an earlier session cannot expire a newly signed-in session',async()=>{
  const original=globalThis.fetch,originalWindow=globalThis.window;const target=new EventTarget();let events=0,release;
  globalThis.window=target;target.addEventListener('appointment-session-expired',()=>events++);
  try{
    globalThis.fetch=()=>new Promise(resolve=>{release=resolve;});const pending=requestJson('/api/state');advanceSessionEpoch();
    release({status:401,ok:false,json:async()=>({error:'Expired'})});await assert.rejects(pending);assert.equal(events,0);
    globalThis.fetch=async()=>({status:401,ok:false,json:async()=>({error:'Expired'})});await assert.rejects(requestJson('/api/state'));assert.equal(events,1);
  }finally{globalThis.fetch=original;globalThis.window=originalWindow;}
});
