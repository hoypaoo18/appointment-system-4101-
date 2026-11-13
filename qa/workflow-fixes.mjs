import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {createServer} from 'node:http';
import {readFile, mkdir, writeFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import mysql from 'mysql2/promise';
import {chromium, expect, request} from '@playwright/test';
import {openDatabase, today} from '../server/database.mjs';
import {webHandler} from '../server/web-handler.mjs';
import {formatBusinessTimestamp} from '../shared/date-time.mjs';

// Every write targets a newly generated disposable database. No email is sent.
const originalName=process.env.DB_NAME, name='appointment_qa_'+randomUUID().replaceAll('-','');
assert.match(name,/^appointment_qa_[a-f0-9]{32}$/);assert.notEqual(name,originalName);
const config={host:process.env.DB_HOST||'127.0.0.1',port:Number(process.env.DB_PORT)||3306,user:process.env.DB_USER||'root',password:process.env.DB_PASSWORD||'',connectTimeout:5000};
Object.assign(process.env,{APP_ENV:'test',NODE_ENV:'development',DB_NAME:name,REQUIRE_CLIENT_EMAIL_VERIFICATION:'false',NOTIFICATION_INTERVAL_MS:'3600000'});
for(const key of ['SMTP_HOST','SMTP_PORT','SMTP_SECURE','SMTP_FROM','SMTP_USER','SMTP_PASSWORD'])delete process.env[key];
const output=new URL('./evidence-workflow-fixes/',import.meta.url),checks=[],apis=[],contexts=[],errors=[];
const pass=message=>{checks.push(message);console.log('PASS: '+message);};
const status=async(response,expected=200)=>{const data=await response.json();assert.equal(response.status(),expected,JSON.stringify(data));return data;};
const future=new Date(Date.parse(today()+'T00:00:00Z')+14*86400000).toISOString().slice(0,10);
const tomorrow=new Date(Date.parse(future+'T00:00:00Z')+86400000).toISOString().slice(0,10);
const client={name:'Workflow QA Client',email:'workflow-client@example.test',password:'WorkflowClientPass123!',organization:'Synthetic QA',phone:'09171234567'};
let admin,database,server,browser,page,created=false;
try{
 await mkdir(output,{recursive:true});admin=await mysql.createConnection(config);
 const [existing]=await admin.query('SELECT SCHEMA_NAME FROM information_schema.SCHEMATA WHERE SCHEMA_NAME=?',[name]);assert.equal(existing.length,0);
 created=true;
 const seed=JSON.parse(await readFile(new URL('../server/seed.json',import.meta.url),'utf8'));
 database=await openDatabase({database:name,seed:{...seed,INITIAL_APPOINTMENTS:[],INITIAL_ACTIVITY:[]}});
 await admin.changeUser({database:name});
 server=createServer(webHandler(database,fileURLToPath(new URL('../dist/',import.meta.url))));
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));const baseURL='http://127.0.0.1:'+server.address().port;
 const roleApis={},ids={};
 for(const [role,email] of [['client',client.email],['assistant','sarah.mitchell@meridian.com'],['executive','margaret.chen@meridian.com'],['admin','j.alderton@meridian.com'],['otherExecutive','robert.hargrove@meridian.com']]){
  const api=await request.newContext({baseURL});apis.push(api);roleApis[role]=api;
  const data=await status(await api.post(role==='client'?'/api/auth/register':'/api/auth/login',{data:role==='client'?client:{email,password:'MeridianDemo123!'}}),role==='client'?201:200);ids[role]=data.user.id;
 }
 const input=(purpose,startTime='14:00',date=future,executiveId='exec-1')=>({clientName:client.name,clientOrg:client.organization,clientEmail:client.email,clientPhone:client.phone,purpose,notes:'Workflow QA',executiveId,date,startTime,duration:30});
 const fixtures=[];
 for(const [purpose,time,date] of [['Started','08:00',future],['At start','10:00',future],['Nearest','10:30',future],['Later today','16:00',future],['Tomorrow','08:00',tomorrow]])fixtures.push((await status(await roleApis.client.post('/api/appointments',{data:input(purpose,time,date)}),201)).appointment);
 const past=(await status(await roleApis.client.post('/api/appointments',{data:input('Past approval','15:00',tomorrow)}),201)).appointment;
 past.date='2000-01-01';await admin.query('UPDATE appointments SET date=?,data=? WHERE id=?',[past.date,JSON.stringify(past),past.id]);
 for(const role of ['executive','admin']){
  const denied=await status(await roleApis[role].post(`/api/appointments/${past.id}/approve`,{data:{updatedAt:past.updatedAt}}),409);assert.match(denied.error,/already started.*Reschedule/i);
 }
 pass('Executive and Admin API reject past-start approvals with reschedule/decline guidance');
 const key=randomUUID(),retry=input('Idempotent booking','11:00',tomorrow,'exec-2');
 const first=await status(await roleApis.client.post('/api/appointments',{data:{...retry,requestKey:key}}),201);
 const second=await status(await roleApis.client.post('/api/appointments',{data:{...retry,requestKey:key}}),201);
 assert.equal(first.appointment.id,second.appointment.id);
 await status(await roleApis.client.post('/api/appointments',{data:{...retry,purpose:'Changed payload',requestKey:key}}),409);
 const [events]=await admin.query('SELECT id FROM activity WHERE appointment_id=?',[first.appointment.id]);assert.equal(events.length,1);
 pass('Repeated booking key returns one saved appointment and one activity event; changed-payload replay is rejected');

 // More than one page, including timestamp ties and unread rows older than page one.
 await admin.query('DELETE FROM notifications WHERE user_id=?',[ids.client]);
 for(let i=0;i<63;i++)await admin.query('INSERT INTO notifications (id,user_id,appointment_id,event_key,occurred_at,read_at,data) VALUES (?,?,?,?,?,?,?)',[
  'NTF-'+randomUUID(),ids.client,fixtures[0].id,'workflow-fixture-'+i,new Date(Date.parse('2032-01-01T00:00:00Z')-Math.floor(i/3)*60000).toISOString(),i%2?null:'2032-01-01T00:00:00.000Z',JSON.stringify({appointmentId:fixtures[0].id,title:'History item '+i,body:'Synthetic in-app notification',action:'pending'})]);
 const firstPage=await status(await roleApis.client.get('/api/notifications'));assert.equal(firstPage.entries.length,50);assert.equal(firstPage.unread,31);assert.equal(firstPage.hasMore,true);
 const secondPage=await status(await roleApis.client.get('/api/notifications?before='+firstPage.nextCursor));assert.equal(secondPage.entries.length,13);assert.equal(secondPage.hasMore,false);
 assert.equal(new Set([...firstPage.entries,...secondPage.entries].map(row=>row.id)).size,63);
 const unread=await status(await roleApis.client.get('/api/notifications?filter=unread'));assert.equal(unread.entries.length,31);assert.ok(unread.entries.every(row=>!row.readAt));
 await status(await roleApis.client.get('/api/notifications?before=invalid'),400);
 const other=await status(await roleApis.otherExecutive.get('/api/notifications'));assert.ok(other.entries.every(row=>!row.title.startsWith('History item')));
 pass('Notification API pages all 63 entries without duplicates, includes older unread entries and preserves recipient scope');
 const allFalse={confirmations:false,rescheduling:false,cancellations:false,reminders:false,conflicts:false};
 await status(await roleApis.client.put('/api/notification-preferences',{data:allFalse}));
 browser=await chromium.launch({headless:true,...(process.env.BROWSER_EXECUTABLE?{executablePath:process.env.BROWSER_EXECUTABLE}:{channel:'chrome'})});
 async function open(role,{fixed=true,width=1440}={}){
  const context=await browser.newContext({storageState:await roleApis[role].storageState(),viewport:{width,height:960},timezoneId:'America/New_York',reducedMotion:'reduce'});contexts.push(context);
  page=await context.newPage();page.setDefaultTimeout(10000);page.on('pageerror',error=>errors.push(error.message));
  if(fixed)await page.clock.setFixedTime(new Date(future+'T10:00:00+08:00'));
  await page.goto(baseURL);await expect(page.locator('main h1')).toContainText('Good morning');return page;
 }
 const nav=(p,label)=>p.getByRole('navigation',{name:'Main navigation',exact:true}).getByRole('button',{name:label,exact:true}).click();
 for(const role of ['client','assistant','executive','admin']){
  const p=await open(role);const expected=role==='executive'?3:4;
  await expect(p.locator('.dashboard-stats').filter({hasText:'Upcoming appointments'}).locator('.dashboard-stat-value').nth(2)).toHaveText(String(expected));
  const upcoming=p.locator('.dashboard-upcoming-row');await expect(upcoming).toHaveCount(expected);
  const texts=await upcoming.allTextContents();assert.ok(texts[0].includes('Nearest'));assert.ok(texts[1].includes('Later today'));assert.ok(texts[2].includes('Tomorrow'));assert.ok(texts.every(text=>!text.includes('Started')&&!text.includes('At start')));
  await nav(p,role==='client'?'My Appointments':'Appointments');await p.getByRole('button',{name:new RegExp('^Upcoming\\s*'+expected+'$')}).click();
  const rows=p.locator('tbody tr');await expect(rows).toHaveCount(expected);assert.ok((await rows.first().textContent()).includes('Nearest'));
  if(['executive','admin'].includes(role)){
   await p.getByRole('button',{name:/^All\s*\d+$/}).click();await p.getByLabel('Search appointments',{exact:true}).fill(past.id);await p.getByRole('button',{name:'View',exact:true}).click();
   await expect(p.getByRole('button',{name:'Approve',exact:true})).toBeDisabled();await expect(p.getByText(/already started\. Ask/)).toBeVisible();
   await p.getByLabel('Reason for declining').fill('Past request');await expect(p.getByRole('button',{name:'Decline',exact:true})).toBeEnabled();
  }
  await p.context().close();
 }
 pass('All four roles show the same upcoming-start rule and nearest-first ordering; past approval is disabled while decline remains available');

 const p=await open('client');let failPreferences=true,preferenceWrites=0;
 await p.route('**/api/notification-preferences',async route=>{
  if(route.request().method()==='PUT')preferenceWrites++;
  if(failPreferences&&route.request().method()==='GET')return route.fulfill({status:503,contentType:'application/json',body:JSON.stringify({error:'Preference load unavailable'})});
  return route.continue();
 });
 await nav(p,'Settings');await p.getByRole('navigation',{name:'Settings sections'}).getByRole('button',{name:'Notifications',exact:true}).click();
 await expect(p.getByRole('alert')).toContainText('Preference load unavailable');
 for(const toggle of await p.getByRole('switch').all())await expect(toggle).toBeDisabled();assert.equal(preferenceWrites,0);
 failPreferences=false;await p.getByRole('button',{name:'Retry',exact:true}).click();
 for(const toggle of await p.getByRole('switch').all()){await expect(toggle).toBeEnabled();await expect(toggle).toHaveAttribute('aria-checked','false');}
 await p.getByRole('switch',{name:'Appointment Confirmations',exact:true}).click();
 await expect(p.getByRole('switch',{name:'Appointment Confirmations',exact:true})).toHaveAttribute('aria-checked','true');
 assert.equal(preferenceWrites,1);assert.deepEqual((await status(await roleApis.client.get('/api/notification-preferences'))).preferences,{...allFalse,confirmations:true});
 pass('Preference failure disables every toggle; Retry reloads saved false values and one change preserves other saved settings');
 await nav(p,'Dashboard');await p.getByRole('button',{name:/^Notifications,/}).click();const panel=p.getByRole('dialog',{name:'Notifications',exact:true});
 await expect(panel.getByRole('button',{name:/History item/})).toHaveCount(50);await panel.getByRole('button',{name:'Load More',exact:true}).click();await expect(panel.getByRole('button',{name:/History item/})).toHaveCount(63);
 await expect(panel).toContainText(formatBusinessTimestamp(firstPage.entries[0].timestamp));
 await panel.getByLabel('Notification filter').selectOption('unread');await expect(panel.getByRole('button',{name:/History item/})).toHaveCount(31);
 await p.setViewportSize({width:390,height:844});await expect.poll(()=>p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
 await p.screenshot({path:fileURLToPath(new URL('mobile-notifications.png',output)),fullPage:true});
 await panel.getByRole('button',{name:'Mark all as read',exact:true}).click();await expect(panel.getByText('No unread notifications.',{exact:true})).toBeVisible();
 assert.equal((await status(await roleApis.client.get('/api/notifications'))).unread,0);await p.context().close();
 pass('Notification dialog loads older entries, filters unread, marks all read and fits a mobile viewport; timestamps stay Manila on a New York device');

 async function discard(p,destination){
  await nav(p,destination);const dialog=p.getByRole('dialog',{name:'Discard unsaved changes?',exact:true});await expect(dialog).toBeVisible();
  await dialog.getByRole('button',{name:'Keep editing',exact:true}).click();await expect(dialog).toHaveCount(0);
  assert.equal(await p.evaluate(()=>{const event=new Event('beforeunload',{cancelable:true});window.dispatchEvent(event);return event.defaultPrevented;}),true);
  await nav(p,destination);await p.getByRole('dialog',{name:'Discard unsaved changes?',exact:true}).getByRole('button',{name:'Discard changes',exact:true}).click();
 }
 for(const role of ['client','assistant']){
  const b=await open(role);await b.locator('header').getByRole('button',{name:'New Appointment',exact:true}).click();
  await b.getByLabel('Organization').fill('Unsaved booking draft');
  await nav(b,'Dashboard');await b.getByRole('button',{name:'Keep editing',exact:true}).click();await expect(b.getByLabel('Organization')).toHaveValue('Unsaved booking draft');
  await discard(b,'Dashboard');await expect(b.locator('main h1')).toContainText('Good morning');await b.context().close();
 }
 for(const role of ['executive','admin']){
  const b=await open(role);await nav(b,role==='admin'?'Executive Availability':'My Availability');await b.getByLabel('Buffer (minutes)',{exact:true}).fill('5');
  if(role==='admin'){
   await b.getByLabel('Executive',{exact:true}).selectOption('exec-2');await b.getByRole('button',{name:'Keep editing',exact:true}).click();await expect(b.getByLabel('Executive',{exact:true})).toHaveValue('exec-1');await expect(b.getByLabel('Buffer (minutes)',{exact:true})).toHaveValue('5');
  }
  await discard(b,'Dashboard');await expect(b.locator('main h1')).toContainText('Good morning');await b.context().close();
 }
 pass('Client/Assistant booking and Executive/Admin availability drafts warn before navigation/unload and retain fields when Keep editing is chosen');

 const a=await open('admin');await nav(a,'User Management');const row=a.getByRole('row').filter({hasText:client.name});let activeWrites=0,release;
 const gate=new Promise(resolve=>{release=resolve;});
 await a.route('**/api/users/*/active',async route=>{activeWrites++;await gate;await route.continue();});
 await row.getByRole('button',{name:'Deactivate',exact:true}).click();let dialog=a.getByRole('dialog',{name:'Deactivate account?',exact:true});await expect(dialog).toContainText(client.name);assert.equal(activeWrites,0);
 await dialog.getByRole('button',{name:'Cancel',exact:true}).click();assert.equal(activeWrites,0);
 await row.getByRole('button',{name:'Deactivate',exact:true}).click();dialog=a.getByRole('dialog',{name:'Deactivate account?',exact:true});await dialog.getByRole('button',{name:'Confirm deactivation',exact:true}).click();
 await expect(dialog.getByRole('button',{name:'Updating account...',exact:true})).toBeDisabled();await expect(dialog.getByRole('button',{name:'Cancel',exact:true})).toBeDisabled();
 await expect(a.locator('tr').filter({hasText:client.name}).locator('button')).toBeDisabled();assert.equal(activeWrites,1);release();await expect(dialog).toHaveCount(0);await expect(row.getByRole('button',{name:'Activate',exact:true})).toBeVisible();
 await row.getByRole('button',{name:'Activate',exact:true}).click();await a.getByRole('button',{name:'Confirm activation',exact:true}).click();await expect(row.getByRole('button',{name:'Deactivate',exact:true})).toBeVisible();
 await a.context().close();pass('Deactivation names the affected account, requires confirmation, prevents repeat submission and shows a busy state; activation still works');

 // Execute the real approval on the server, then deliberately lose its response.
 const e=await open('executive');await nav(e,'Approval Requests');await e.getByLabel('Search appointments',{exact:true}).fill(fixtures[2].id);await e.getByRole('button',{name:'View',exact:true}).click();
 let approvalWrites=0,approvalStarted=0;const beforeApproval=await status(await roleApis.executive.get('/api/state'));
 await e.route('**/api/state',async route=>{
  if(approvalWrites&&Date.now()-approvalStarted<15000)return route.fulfill({status:200,contentType:'application/json',body:JSON.stringify(beforeApproval)});
  await route.continue();
 });
 await e.route('**/api/appointments/*/approve',async route=>{approvalWrites++;approvalStarted=Date.now();const response=await route.fetch();await new Promise(resolve=>setTimeout(resolve,16500));await route.fulfill({response}).catch(()=>{});});
 await e.getByRole('button',{name:'Approve',exact:true}).click();await expect(e.getByRole('heading',{name:'Approval required',exact:true})).toHaveCount(0,{timeout:30000});
 assert.equal(approvalWrites,1);assert.ok(Date.now()-approvalStarted>=14000);await expect(e.getByText('The appointment result was verified from the saved record.',{exact:true})).toBeVisible();assert.equal((await status(await roleApis.executive.get('/api/state'))).appointments.find(row=>row.id===fixtures[2].id).status,'confirmed');
 await e.context().close();pass('Lost approval response times out, reads the saved record and recovers the confirmed status without repeating approval');

 // Existing API sessions for the deactivated client were revoked. Sign in again.
 await status(await roleApis.client.post('/api/auth/login',{data:{email:client.email,password:client.password}}));
 const b=await open('client');await b.locator('header').getByRole('button',{name:'New Appointment',exact:true}).click();await b.getByRole('button',{name:'Continue',exact:true}).click();
 await b.getByLabel('Meeting Purpose').fill('Lost response booking');await b.getByRole('button',{name:'Continue',exact:true}).click();await b.getByRole('button',{name:/Victoria Santos/}).click();await b.getByRole('button',{name:'Continue',exact:true}).click();
 await b.getByLabel('Appointment Date').fill(tomorrow);await b.getByLabel('Start Time').selectOption('14:00');await b.getByRole('button',{name:'Check Availability',exact:true}).click();await b.getByRole('button',{name:'Continue to Review',exact:true}).click();
 let bookingWrites=0;
 await b.route('**/api/appointments',async route=>{if(route.request().method()!=='POST')return route.continue();bookingWrites++;const response=await route.fetch();await new Promise(resolve=>setTimeout(resolve,16500));await route.fulfill({response}).catch(()=>{});});
 await b.getByRole('button',{name:'Submit Appointment Request',exact:true}).click();await expect(b.getByRole('heading',{name:'Awaiting Approval',exact:true})).toBeVisible({timeout:30000});
 assert.equal(bookingWrites,1);const [bookings]=await admin.query("SELECT id FROM appointments WHERE JSON_UNQUOTE(JSON_EXTRACT(data,'$.purpose'))=?",['Lost response booking']);assert.equal(bookings.length,1);
 await b.screenshot({path:fileURLToPath(new URL('recovered-booking.png',output)),fullPage:true});await b.context().close();
 pass('Lost booking response times out and verifies the saved Pending appointment without creating a duplicate or requiring another submission');
 const blocked=await open('client');await blocked.locator('header').getByRole('button',{name:'New Appointment',exact:true}).click();await blocked.getByRole('button',{name:'Continue',exact:true}).click();
 await blocked.getByLabel('Meeting Purpose').fill('Failed recovery read');await blocked.getByRole('button',{name:'Continue',exact:true}).click();await blocked.getByRole('button',{name:/Victoria Santos/}).click();await blocked.getByRole('button',{name:'Continue',exact:true}).click();
 await blocked.getByLabel('Appointment Date').fill(tomorrow);await blocked.getByLabel('Start Time').selectOption('15:00');await blocked.getByRole('button',{name:'Check Availability',exact:true}).click();await blocked.getByRole('button',{name:'Continue to Review',exact:true}).click();
 let droppedWrites=0,failRecovery=true;
 await blocked.route('**/api/state',async route=>{
  if(droppedWrites&&failRecovery)return route.fulfill({status:503,contentType:'application/json',body:JSON.stringify({error:'Recovery unavailable'})});
  await route.continue();
 });
 await blocked.route('**/api/appointments',async route=>{if(route.request().method()!=='POST')return route.continue();droppedWrites++;await route.fetch();await route.abort('failed');});
 await blocked.getByRole('button',{name:'Submit Appointment Request',exact:true}).click();await expect(blocked.getByText('The save result is still uncertain. Check the saved result before another submission.',{exact:true})).toBeVisible();
 await expect(blocked.getByRole('button',{name:'Submit Appointment Request',exact:true})).toBeDisabled();assert.equal(droppedWrites,1);
 failRecovery=false;await blocked.getByRole('button',{name:'Check saved result',exact:true}).click();await blocked.getByRole('button',{name:'View saved appointment',exact:true}).click();
 await blocked.getByRole('button',{name:'Discard changes',exact:true}).click();await expect(blocked.locator('main h1')).toHaveText('Failed recovery read');assert.equal(droppedWrites,1);
 const [recoveredRows]=await admin.query("SELECT id FROM appointments WHERE JSON_UNQUOTE(JSON_EXTRACT(data,'$.purpose'))=?",['Failed recovery read']);assert.equal(recoveredRows.length,1);await blocked.context().close();
 pass('If recovery also fails, another booking submission stays disabled; Check saved result finds the single saved record and provides a review link');
 assert.deepEqual(errors,[]);pass('No uncaught browser errors during the tested workflows');
 await writeFile(new URL('results.json',output),JSON.stringify({passed:true,checks,email:'Not modified or tested; disabled only in this disposable test process'},null,2));
}catch(error){
 if(page&&!page.isClosed())console.log(await page.evaluate(()=>({viewport:innerWidth,width:document.documentElement.scrollWidth,overflow:[...document.querySelectorAll('body *')].filter(e=>e.getBoundingClientRect().right>innerWidth+1&&!e.closest('.app-sidebar')).slice(0,8).map(e=>({tag:e.tagName,class:e.className,right:e.getBoundingClientRect().right}))})).catch(()=>({})));
 if(page&&!page.isClosed())await page.screenshot({path:fileURLToPath(new URL('failure.png',output)),fullPage:true}).catch(()=>{});
 await writeFile(new URL('results.json',output),JSON.stringify({passed:false,checks,error:error.message},null,2)).catch(()=>{});throw error;
}finally{
 if(browser)await browser.close();for(const api of apis)await api.dispose();if(server){server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}if(database)await database.close();
 if(admin){try{if(created&&/^appointment_qa_[a-f0-9]{32}$/.test(name)&&name!==originalName)await admin.query('DROP DATABASE IF EXISTS '+mysql.escapeId(name));}finally{await admin.end();}}
}
