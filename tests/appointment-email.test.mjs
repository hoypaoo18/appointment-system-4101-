import test from 'node:test';
import assert from 'node:assert/strict';
import nodemailer from 'nodemailer';
import {renderAppointmentEmail,snapshotAppointmentEmail} from '../server/appointment-email.mjs';
import {notificationStore} from '../server/notifications.mjs';

const appointment={id:'APT-12345678-1234-4567-8123-123456789012',clientName:'Juan Dela Cruz',purpose:'Project consultation',date:'2030-01-08',startTime:'13:30',duration:30,executiveId:'exec-1',updatedAt:'2030-01-01T00:00:00Z'};
const recipient={id:'client',name:'Juan Dela Cruz',role:'client',email:'client@example.test'};
const message=(action='confirmed',changes={},user=recipient)=>({action,appointmentId:appointment.id,email:snapshotAppointmentEmail({...appointment,...changes},user,'Margaret Chen')});

test('Appointment emails are concise branded multipart-ready templates with embedded PNG and Manila schedule',()=>{
 const email=renderAppointmentEmail(message());
 assert.equal(email.subject,'Appointment confirmed | Meridian');
 assert.match(email.text,/Hello Juan Dela Cruz,/);assert.match(email.text,/Executive: Margaret Chen/);
 assert.match(email.text,/Tuesday, Jan 8, 2030/);assert.match(email.text,/1:30 PM – 2:00 PM/);
 assert.match(email.text,/Asia\/Manila \(UTC\+08:00\)/);assert.match(email.html,/lang="en"/);
 assert.match(email.html,/cid:meridian-mark@appointment.local/);assert.match(email.html,/alt="Meridian calendar logo"/);
 assert.match(email.html,/max-width:560px/);assert.match(email.html,/table-layout:fixed/);
 assert.equal(email.attachments.length,1);assert.equal(email.attachments[0].contentType,'image/png');
 assert.deepEqual([...email.attachments[0].content.subarray(0,8)],[137,80,78,71,13,10,26,10]);
 assert.ok(email.text.split(/\s+/).length<150);
 assert.ok(!/https?:\/\//.test(email.html),'No external image or font requests');
});

test('Each existing event gets appropriate client copy and declined requests are distinguished from cancellation',()=>{
 const expected={pending:'Appointment request received',confirmed:'Appointment confirmed',rescheduled:'Appointment rescheduled',cancelled:'Appointment cancelled',reminder:'Upcoming appointment reminder',updated:'Appointment details updated',conflict:'Appointment schedule conflict'};
 for(const [action,title]of Object.entries(expected)){const email=renderAppointmentEmail(message(action));assert.equal(email.subject,title+' | Meridian');assert.match(email.html,/<h1 /);}
 assert.match(renderAppointmentEmail(message('pending')).text,/awaiting approval/);
 const declined=renderAppointmentEmail(message('cancelled',{cancellationReason:'Declined: Executive unavailable'}));
 assert.equal(declined.subject,'Appointment request declined | Meridian');assert.match(declined.text,/Reason: Executive unavailable/);assert.ok(!declined.text.includes('Reason: Declined:'));
 const moved=renderAppointmentEmail(message('rescheduled',{rescheduleReason:'Updated meeting time'}));assert.match(moved.text,/Reason: Updated meeting time/);
 for(const role of ['assistant','executive','admin']){const email=renderAppointmentEmail(message('pending',{}, {...recipient,name:'Office Staff',role}));assert.match(email.text,/Hello Office Staff/);assert.match(email.text,/Juan Dela Cruz has submitted/);assert.ok(!email.text.includes('Your request has been received'));assert.ok(!email.text.includes('Approve this request'));}
});

test('User content is escaped, long fields are bounded, private notes are excluded, and references stay intact',()=>{
 const dangerous='<img src=x onerror="alert(1)"> & <script>alert(2)</script>';
 const email=renderAppointmentEmail(message('cancelled',{purpose:dangerous,cancellationReason:dangerous,notes:'Private internal notes'}, {...recipient,name:dangerous}));
 assert.ok(!email.html.includes('<script>'));assert.ok(!email.html.includes('<img src=x'));
 assert.match(email.html,/&lt;img/);assert.match(email.html,/&amp;/);assert.ok(!email.text.includes('Private internal notes'));
 const long=renderAppointmentEmail(message('confirmed',{purpose:'A'.repeat(2000)}));assert.ok(!long.text.includes('A'.repeat(201)));assert.match(long.text,/…/);
 assert.ok(long.text.includes(appointment.id));assert.ok(!long.subject.includes(dangerous));
 const invalid=renderAppointmentEmail(message('confirmed',{date:'invalid',startTime:'invalid'}));assert.ok(!invalid.text.includes('Invalid Date'));assert.ok(!invalid.text.includes('Time:'));
});

test('Queued event snapshots stay unchanged after a booking is edited; legacy queue messages still render',()=>{
 const source=structuredClone(appointment),snapshot=snapshotAppointmentEmail(source,recipient,'Margaret Chen');
 source.date='2035-01-01';source.purpose='Later change';
 const email=renderAppointmentEmail({action:'confirmed',email:snapshot});assert.match(email.text,/Jan 8, 2030/);assert.ok(!email.text.includes('Later change'));
 const legacy=renderAppointmentEmail({action:'pending',title:'Appointment pending',body:'Previously queued appointment summary <example>',appointmentId:'APT-legacy'});
 assert.match(legacy.text,/Previously queued appointment summary/);assert.match(legacy.html,/&lt;example&gt;/);assert.ok(legacy.html.includes('cid:'));assert.ok(!legacy.text.includes('Assigned executive'));
});

test('The event store preserves in-app text and queues personalized event-time email details only for existing eligible recipients',async()=>{
 const inserts=[],outbox=[];
 const users=[recipient,{id:'executive',name:'Margaret Chen',role:'executive',email:'executive@example.test',executive_id:'exec-1'},{id:'admin',name:'Office Admin',role:'admin',email:'admin@example.test'}];
 const query=async(sql,params=[])=>{
  if(sql.startsWith('SELECT id,name,email,role')){assert.ok(sql.includes("role='executive' AND executive_id=?"));assert.deepEqual(params,['exec-1',recipient.id]);return users;}
  if(sql.startsWith('SELECT name FROM executives'))return [{name:'Margaret Chen'}];
  if(sql.startsWith('SELECT data FROM notification_preferences'))return [];
  if(sql.startsWith('INSERT IGNORE INTO notifications')){inserts.push(params);return {affectedRows:1};}
  if(sql.startsWith('INSERT INTO notification_outbox')){outbox.push(params);return {affectedRows:1};}
  throw Error(sql);
 };
 await notificationStore(query,fn=>fn()).event({...appointment,clientUserId:recipient.id},'pending');
 assert.equal(inserts.length,3);assert.equal(outbox.length,3);
 for(let index=0;index<users.length;index++){const saved=JSON.parse(inserts[index][5]);assert.equal(saved.action,'pending');assert.equal(saved.title,'Appointment pending');assert.match(saved.body,/Juan Dela Cruz: Project consultation/);assert.equal(saved.version,appointment.updatedAt);assert.equal(saved.email.recipientRole,users[index].role);assert.equal(saved.email.appointment.date,appointment.date);assert.equal(saved.email.executiveName,'Margaret Chen');}
});

test('The actual email worker composes HTML, plain text and inline-logo MIME without changing recipient or retry behavior',async()=>{
 const original=nodemailer.createTransport,keys=['SMTP_HOST','SMTP_FROM','SMTP_USER','SMTP_PASSWORD','SMTP_PORT','SMTP_SECURE'];
 const previous=Object.fromEntries(keys.map(key=>[key,process.env[key]]));for(const key of keys)delete process.env[key];
 process.env.SMTP_HOST='127.0.0.1';process.env.SMTP_FROM='Meridian <office@example.test>';
 const transport=original({streamTransport:true,buffer:true,newline:'windows'}),captured=[];let state='pending';
 const row={id:'NTF-template-test',recipient:recipient.email,user_id:recipient.id,appointment_id:appointment.id,attempts:0,data:JSON.stringify(message())};
 nodemailer.createTransport=()=>({close(){},async sendMail(options){const result=await transport.sendMail(options);captured.push({options,raw:result.message.toString()});return result;}});
 const query=async(sql,params=[])=>{
  if(sql.startsWith('SELECT data FROM appointments WHERE status'))return [];
  if(sql.includes("SET status='uncertain'"))return {affectedRows:0};
  if(sql.startsWith('SELECT o.*,n.data'))return state==='pending'?[row]:[];
  if(sql.includes("SET status='sending'")){state='sending';return {affectedRows:1};}
  if(sql.startsWith('SELECT active,role,executive_id,email'))return [{...recipient,active:1}];
  if(sql.startsWith('SELECT data FROM notification_preferences'))return [];
  if(sql.startsWith('SELECT user_id FROM client_appointments'))return [{user_id:recipient.id}];
  if(sql.includes("SET status='sent'")){state='sent';return {affectedRows:1};}
  if(sql.includes('SET status=?'))throw Error('Unexpected send failure: '+params[1]);
  throw Error(sql);
 };
 try{
  const store=notificationStore(query,fn=>fn());await store.tick();await store.tick();assert.equal(captured.length,1);assert.equal(state,'sent');
  const {options,raw}=captured[0];assert.equal(options.to,recipient.email);assert.equal(options.messageId,'<NTF-template-test@appointment.local>');assert.match(raw,/Content-Type: text\/plain/);assert.match(raw,/Content-Type: text\/html/);assert.match(raw,/Content-Type: image\/png/);assert.match(raw,/Content-ID: <meridian-mark@appointment.local>/);assert.match(raw,/Content-Disposition: inline/);
 }finally{nodemailer.createTransport=original;transport.close();for(const [key,value]of Object.entries(previous))value===undefined?delete process.env[key]:process.env[key]=value;}
});
