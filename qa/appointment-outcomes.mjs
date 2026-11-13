import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {createServer} from 'node:http';
import {readFile,mkdir,writeFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import mysql from 'mysql2/promise';
import {chromium,expect,request} from '@playwright/test';
import {openDatabase,today} from '../server/database.mjs';
import {webHandler} from '../server/web-handler.mjs';

const originalName=process.env.DB_NAME,name='appointment_qa_'+randomUUID().replaceAll('-','');
assert.match(name,/^appointment_qa_[a-f0-9]{32}$/);assert.notEqual(name,originalName);
const config={host:process.env.DB_HOST||'127.0.0.1',port:Number(process.env.DB_PORT)||3306,user:process.env.DB_USER||'root',password:process.env.DB_PASSWORD||'',connectTimeout:5000};
Object.assign(process.env,{APP_ENV:'test',NODE_ENV:'development',DB_NAME:name,REQUIRE_CLIENT_EMAIL_VERIFICATION:'false',NOTIFICATION_INTERVAL_MS:'3600000'});
for(const key of ['SMTP_HOST','SMTP_PORT','SMTP_SECURE','SMTP_FROM','SMTP_USER','SMTP_PASSWORD'])delete process.env[key];
const output=new URL('./evidence-appointment-outcomes/',import.meta.url),checks=[],apis=[],errors=[];
const pass=message=>{checks.push(message);console.log('PASS: '+message);};
const status=async(response,expected=200)=>{const data=await response.json();assert.equal(response.status(),expected,JSON.stringify(data));return data;};
const future=new Date(Date.parse(today()+'T00:00:00Z')+14*86400000).toISOString().slice(0,10);
const client={name:'Outcome Client',email:'outcome-client@example.test',password:'OutcomeClientPass123!',organization:'Synthetic QA',phone:'09171234567'};
let admin,database,server,browser,page,created=false;
try{
 await mkdir(output,{recursive:true});admin=await mysql.createConnection(config);
 assert.equal((await admin.query('SELECT SCHEMA_NAME FROM information_schema.SCHEMATA WHERE SCHEMA_NAME=?',[name]))[0].length,0);created=true;
 const seed=JSON.parse(await readFile(new URL('../server/seed.json',import.meta.url),'utf8'));
 const options={database:name,seed:{...seed,INITIAL_APPOINTMENTS:[],INITIAL_ACTIVITY:[]}};
 database=await openDatabase(options);await admin.changeUser({database:name});
 const legacy={id:'APT-legacy-preserved',executiveId:'exec-3',date:future,startTime:'17:00',duration:30,status:'confirmed',clientName:'Legacy visitor',clientOrg:'QA',clientEmail:'legacy@example.test',clientPhone:'09171234567',purpose:'Preserved legacy appointment',notes:'Migration fixture',createdAt:new Date().toISOString(),updatedAt:new Date().toISOString(),createdBy:'QA',updatedBy:'QA'};
 await admin.query('INSERT INTO appointments VALUES (?,?,?,?,?,?,?)',[legacy.id,legacy.executiveId,legacy.date,1020,30,legacy.status,JSON.stringify(legacy)]);
 // Simulate an existing pre-upgrade database, then verify an idempotent upgrade.
 await database.close();database=null;
 await admin.query("ALTER TABLE appointments MODIFY COLUMN status ENUM('pending','confirmed','rescheduled','completed','cancelled') NOT NULL");await admin.query('DELETE FROM migrations WHERE version=9');
 const beforeUsers=(await admin.query('SELECT id FROM users ORDER BY id'))[0];
 database=await openDatabase(options);assert.match((await admin.query("SHOW COLUMNS FROM appointments LIKE 'status'"))[0][0].Type,/no-show/);await database.close();database=await openDatabase(options);
 assert.deepEqual((await admin.query('SELECT id FROM users ORDER BY id'))[0],beforeUsers);assert.equal((await admin.query('SELECT version FROM migrations WHERE version=9'))[0].length,1);assert.deepEqual(JSON.parse((await admin.query('SELECT data FROM appointments WHERE id=?',[legacy.id]))[0][0].data),legacy);
 pass('Migration 9 upgrades an existing status enum, preserves users/appointments and can run repeatedly');
 server=createServer(webHandler(database,fileURLToPath(new URL('../dist/',import.meta.url))));await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));const baseURL='http://127.0.0.1:'+server.address().port;
 const roleApis={};
 for(const [role,email] of [['client',client.email],['assistant','sarah.mitchell@meridian.com'],['executive','margaret.chen@meridian.com'],['admin','j.alderton@meridian.com'],['otherExecutive','robert.hargrove@meridian.com']]){
  const api=await request.newContext({baseURL});apis.push(api);roleApis[role]=api;
  await status(await api.post(role==='client'?'/api/auth/register':'/api/auth/login',{data:role==='client'?client:{email,password:'MeridianDemo123!'}}),role==='client'?201:200);
 }
 const book=async(purpose,startTime,approved=true)=>{
  let row=(await status(await roleApis.client.post('/api/appointments',{data:{clientName:client.name,clientOrg:client.organization,clientEmail:client.email,clientPhone:client.phone,purpose,notes:'Outcome QA',executiveId:'exec-1',date:future,startTime,duration:30}}),201)).appointment;
  if(approved)row=(await status(await roleApis.executive.post(`/api/appointments/${row.id}/approve`,{data:{updatedAt:row.updatedAt}}))).appointment;
  return row;
 };
 const elapsed=async row=>{row={...row,date:'2001-01-01'};await admin.query('UPDATE appointments SET date=?,data=? WHERE id=?',[row.date,JSON.stringify(row),row.id]);return row;};
 const overdue=await elapsed(await book('Past due request','08:00',false));
 const noShow=await elapsed(await book('Missed client meeting','09:00'));
 const complete=await elapsed(await book('Attended meeting','10:00'));
 let moved=await book('Rescheduled missed meeting','11:00');
 moved=(await status(await roleApis.assistant.post(`/api/appointments/${moved.id}/reschedule`,{data:{date:future,startTime:'11:30',duration:30,updatedAt:moved.updatedAt,reason:'Client asked to move the meeting'}}))).appointment;
 moved=(await status(await roleApis.executive.post(`/api/appointments/${moved.id}/approve`,{data:{updatedAt:moved.updatedAt}}))).appointment;await elapsed(moved);moved.date='2001-01-01';
 // Exercise the rescheduled status too, without changing ownership or approval.
 moved.status='rescheduled';await admin.query('UPDATE appointments SET status=?,data=? WHERE id=?',[moved.status,JSON.stringify(moved),moved.id]);
 const futureMeeting=await book('Future confirmed meeting','13:00');
 const toReschedule=await elapsed(await book('Overdue request to move','14:00',false));
 const toCancel=await elapsed(await book('Meeting did not proceed','15:00'));
 const act=async(role,row,action,data={},expected=200)=>status(await roleApis[role].post(`/api/appointments/${row.id}/${action}`,{data:{updatedAt:row.updatedAt,...data}}),expected);
 for(const role of ['client','executive','admin','otherExecutive'])await act(role,noShow,'no-show',{reason:'Unauthorized'},403);
 await act('assistant',futureMeeting,'no-show',{reason:'Too early'},409);await act('assistant',overdue,'no-show',{reason:'Never approved'},409);
 for(const reason of ['', '   ', 'x'.repeat(2001),123])await act('assistant',noShow,'no-show',{reason},400);
 await act('assistant',noShow,'no-show',{reason:'Valid',updatedAt:'stale'},409);
 const saved=(await act('assistant',moved,'no-show',{reason:'Client did not attend the rescheduled meeting'})).appointment;
 assert.equal(saved.status,'no-show');assert.equal(saved.date,moved.date);assert.equal(saved.startTime,moved.startTime);assert.equal(saved.clientUserId,moved.clientUserId);
 for(const operation of ['no-show','complete','cancel','reschedule'])await act('assistant',saved,operation,{reason:'Closed record',date:future,startTime:'16:00',duration:30},409);
 await status(await roleApis.assistant.put('/api/appointments/'+saved.id,{data:{...saved,purpose:'Illegal edit'}}),409);
 await act('assistant',toCancel,'cancel',{reason:''},400);
 assert.equal((await status(await roleApis.client.get('/api/state'))).appointments.find(row=>row.id===noShow.id).status,'confirmed');
 assert.equal((await status(await roleApis.client.get('/api/state'))).appointments.find(row=>row.id===overdue.id).status,'pending');
 assert.ok(!(await status(await roleApis.otherExecutive.get('/api/state'))).appointments.some(row=>row.id===saved.id));
 pass('No-show enforces Assistant-only access, approved/end-time eligibility, required notes, concurrency, ownership and closed-record protection; elapsed time alone changes no status');
 assert.equal((await act('assistant',complete,'complete')).appointment.status,'completed');
 pass('Manual completion still works for an attended meeting after its scheduled end');
 browser=await chromium.launch({headless:true,...(process.env.BROWSER_EXECUTABLE?{executablePath:process.env.BROWSER_EXECUTABLE}:{channel:'chrome'})});
 const nav=(p,label)=>p.getByRole('navigation',{name:'Main navigation',exact:true}).getByRole('button',{name:label,exact:true}).click();
 async function open(role){const context=await browser.newContext({storageState:await roleApis[role].storageState(),viewport:{width:1440,height:960},timezoneId:'America/New_York',reducedMotion:'reduce'});page=await context.newPage();page.setDefaultTimeout(10000);page.on('pageerror',e=>errors.push(e.message));await page.goto(baseURL);await expect(page.locator('main h1')).toContainText('Good morning');return page;}
 async function detail(p,id){await nav(p,'Appointments');await p.getByLabel('Search appointments',{exact:true}).fill(id);await p.getByRole('button',{name:'View',exact:true}).click();}
 for(const role of ['client','assistant','executive','admin']){
  const p=await open(role);await expect(p.getByRole('region',{name:'Appointments needing attention'})).toBeVisible();
  if(role==='client')await expect(p.getByRole('region',{name:'Appointments needing attention'})).toContainText('office');
  await nav(p,role==='client'?'My Appointments':'Appointments');await p.getByRole('button',{name:/^Past due\s*2$/}).click();await expect(p.locator('tbody tr')).toHaveCount(2);
  await p.getByRole('button',{name:/^Awaiting completion\s*2$/}).click();await expect(p.locator('tbody tr')).toHaveCount(2);
  await expect(p.getByRole('button',{name:'Record No-show',exact:true})).toHaveCount(role==='assistant'?2:0);
  await p.getByRole('button',{name:/^No-show\s*1$/}).click();await expect(p.locator('tbody tr')).toHaveCount(1);await p.getByRole('button',{name:'View',exact:true}).click();await expect(p.getByText(saved.noShowReason,{exact:true}).first()).toBeVisible();
  await p.context().close();
 }
 pass('All roles see scoped follow-up counts, Past due/Awaiting completion filters and No-show records; only Assistant sees the action');
 // A policy change must never retroactively approve a Pending staff request.
 const staffPolicy=(await status(await roleApis.admin.get('/api/executive-schedules'))).schedules.find(row=>row.id==='exec-2').policy;
 await status(await roleApis.admin.put('/api/executive-schedules/exec-2',{data:{...staffPolicy,requireApproval:true}}));
 let pendingStaff=(await status(await roleApis.assistant.post('/api/appointments',{data:{clientName:'Staff booking visitor',clientOrg:'QA',clientEmail:'staff-visitor@example.test',clientPhone:'09171234567',purpose:'Pending staff approval regression',notes:'Policy toggle regression',executiveId:'exec-2',date:future,startTime:'16:30',duration:30}}),201)).appointment;
 assert.equal(pendingStaff.status,'pending');assert.equal(pendingStaff.clientUserId,undefined);
 await status(await roleApis.admin.put('/api/executive-schedules/exec-2',{data:{...(await status(await roleApis.admin.get('/api/executive-schedules'))).schedules.find(row=>row.id==='exec-2').policy,requireApproval:false}}));
 pendingStaff=await elapsed(pendingStaff);
 const refused=await act('assistant',pendingStaff,'complete',{},409);assert.match(refused.error,/Approve the appointment/);
 const unchanged=(await status(await roleApis.assistant.get('/api/state'))).appointments.find(row=>row.id===pendingStaff.id);assert.deepEqual(unchanged,pendingStaff);
 const blocked=await open('assistant');let policyReads=0;
 await blocked.route('**/api/executive-schedules',async route=>{policyReads++;await route.abort();});
 await detail(blocked,pendingStaff.id);await blocked.getByRole('button',{name:'Mark as Completed',exact:true}).click();
 const completion=blocked.getByRole('dialog',{name:'Complete Appointment',exact:true});await expect(completion).toContainText('Approve this appointment before completing it.');await expect(completion.getByRole('button',{name:'Mark as Completed',exact:true})).toBeDisabled();assert.equal(policyReads,0);
 await completion.getByRole('button',{name:'Cancel',exact:true}).click();await blocked.context().close();
 await act('assistant',pendingStaff,'cancel',{reason:'Close the synthetic regression fixture'});
 pass('Pending staff booking remains blocked in API and UI after approval policy is switched off and meeting end has passed; saved record stays unchanged and no policy fetch can bypass the guard');
 const p=await open('assistant');await detail(p,noShow.id);await expect(p.getByRole('note')).toContainText('mark Completed');await p.getByRole('button',{name:'Record No-show',exact:true}).click();
 const dialog=p.getByRole('dialog',{name:'Record No-show',exact:true});await expect(dialog.getByRole('button',{name:'Confirm No-show',exact:true})).toBeDisabled();
 await dialog.getByLabel('No-show reason / notes').fill('Client absent; office attempted to contact them.');let writes=0;
 await p.route('**/api/appointments/*/no-show',async route=>{writes++;await new Promise(resolve=>setTimeout(resolve,250));await route.continue();});
 await dialog.getByRole('button',{name:'Confirm No-show',exact:true}).click();await expect(dialog).toHaveCount(0);assert.equal(writes,1);
 await expect(p.getByText('Client absent; office attempted to contact them.',{exact:true}).first()).toBeVisible();await expect(p.getByRole('button',{name:'Record No-show',exact:true})).toHaveCount(0);
 await nav(p,'Appointment History');await p.getByLabel('Filter history by status').selectOption('no-show');await expect(p.locator('tbody tr')).toHaveCount(2);
 pass('Assistant records No-show with required notes once; it appears in history and cannot be edited or completed afterward');
 await detail(p,toReschedule.id);await expect(p.getByRole('note')).toContainText('passed its start time');await p.getByRole('button',{name:'Reschedule',exact:true}).click();
 const reschedule=p.getByRole('dialog',{name:'Reschedule Appointment',exact:true});await reschedule.getByLabel('New Date',{exact:true}).fill(future);await reschedule.getByLabel('New Start Time').selectOption('16:00');await reschedule.getByRole('button',{name:'Check Availability',exact:true}).click();
 await expect(reschedule.getByRole('button',{name:'Confirm Reschedule',exact:true})).toBeDisabled();await reschedule.getByLabel('Rescheduling reason').fill('Request expired before approval; client agreed to a new time.');await reschedule.getByRole('button',{name:'Confirm Reschedule',exact:true}).click();await expect(reschedule).toHaveCount(0);
 const rescheduled=(await status(await roleApis.assistant.get('/api/state'))).appointments.find(row=>row.id===toReschedule.id);assert.equal(rescheduled.status,'pending');assert.equal(rescheduled.previousDate,toReschedule.date);assert.equal(rescheduled.rescheduleReason,'Request expired before approval; client agreed to a new time.');
 await expect(p.getByText(rescheduled.rescheduleReason,{exact:true}).first()).toBeVisible();
 pass('Past due request can be rescheduled with a reason; previous schedule/history is preserved and client request requires approval again');
 await detail(p,toCancel.id);await p.getByRole('button',{name:'Cancel Appointment',exact:true}).click();const cancel=p.getByRole('dialog',{name:'Cancel Appointment',exact:true});await expect(cancel.getByRole('button',{name:'Cancel Appointment',exact:true})).toBeDisabled();await cancel.getByLabel('Cancellation Reason').selectOption('Other');await cancel.getByLabel('Other cancellation reason').fill('Meeting did not proceed; client requested closure.');await cancel.getByRole('button',{name:'Cancel Appointment',exact:true}).click();await expect(cancel).toHaveCount(0);await expect(p.getByText('Meeting did not proceed; client requested closure.',{exact:true}).first()).toBeVisible();
 const declined=(await act('executive',overdue,'decline',{reason:'Request elapsed; client advised to rebook'})).appointment;assert.equal(declined.status,'cancelled');assert.match(declined.cancellationReason,/Declined:/);
 pass('Cancellation requires and preserves a reason; selected Executive can still decline an expired Pending request');
 await nav(p,'Dashboard');await expect(p.locator('[data-status="no-show"].dashboard-status-item')).toContainText('2');await p.setViewportSize({width:390,height:844});await expect.poll(()=>p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);await p.screenshot({path:fileURLToPath(new URL('mobile-dashboard.png',output)),fullPage:true});await p.context().close();
 const cp=await open('client');await nav(cp,'My Appointments');await cp.getByRole('button',{name:/^No-show\s*2$/}).click();await cp.getByLabel('Search appointments',{exact:true}).fill(noShow.id);await cp.getByRole('button',{name:'View',exact:true}).click();await expect(cp.getByText('Client absent; office attempted to contact them.',{exact:true}).first()).toBeVisible();await cp.setViewportSize({width:390,height:844});await expect.poll(()=>cp.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);await cp.screenshot({path:fileURLToPath(new URL('client-outcome.png',output)),fullPage:true});await cp.context().close();
 const audit=await status(await roleApis.admin.get('/api/audit-logs?action=appointment.no-show'));assert.equal(audit.total,2);assert.ok(audit.entries.every(row=>row.details.reason));
 const [history]=await admin.query('SELECT data FROM activity WHERE appointment_id=?',[noShow.id]);assert.ok(history.some(row=>JSON.parse(row.data).note==='Client absent; office attempted to contact them.'));
 assert.deepEqual(errors,[]);pass('Client sees the recorded outcome; summary, audit/history reasons and mobile layouts work with no uncaught browser errors');
 await writeFile(new URL('results.json',output),JSON.stringify({passed:true,checks},null,2));
}catch(error){if(page&&!page.isClosed())await page.screenshot({path:fileURLToPath(new URL('failure.png',output)),fullPage:true}).catch(()=>{});await writeFile(new URL('results.json',output),JSON.stringify({passed:false,checks,error:error.message},null,2)).catch(()=>{});throw error;}
finally{
 if(browser)await browser.close();for(const api of apis)await api.dispose();if(server){server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}if(database)await database.close();
 if(admin){try{if(created&&/^appointment_qa_[a-f0-9]{32}$/.test(name)&&name!==originalName)await admin.query('DROP DATABASE IF EXISTS '+mysql.escapeId(name));}finally{await admin.end();}}
}
