import test from 'node:test';
import assert from 'node:assert/strict';
import {appointmentFollowUp,canMarkNoShow,isClosedAppointment,isUpcomingAppointment,canCompleteAppointment,slotAvailability,scheduleDefaults} from '../shared/appointment-rules.mjs';

const appointment={id:'fixture',executiveId:'exec-1',date:'2030-01-08',startTime:'10:00',duration:30,status:'confirmed'};
const start=Date.parse('2030-01-08T10:00:00+08:00'),end=start+30*60000;
test('Past due starts at the exact Manila start; awaiting completion starts at the end without changing stored status',()=>{
 const pending={...appointment,status:'pending'};
 assert.equal(appointmentFollowUp(pending,start-1),null);assert.equal(appointmentFollowUp(pending,start),'past-due');
 for(const status of ['confirmed','rescheduled']){
  const row={...appointment,status};assert.equal(appointmentFollowUp(row,end-1),null);assert.equal(appointmentFollowUp(row,end),'awaiting-completion');assert.equal(row.status,status);
 }
 for(const status of ['completed','cancelled','no-show'])assert.equal(appointmentFollowUp({...appointment,status},end+1),null);
 assert.equal(appointmentFollowUp({...appointment,date:'invalid'},end),null);
});
test('No-show requires an approved status and a completed scheduled time window',()=>{
 for(const status of ['confirmed','rescheduled']){
  const row={...appointment,status};assert.equal(canMarkNoShow(row,end-1),false);assert.equal(canMarkNoShow(row,end),true);
 }
 for(const status of ['pending','completed','cancelled','no-show'])assert.equal(canMarkNoShow({...appointment,status},end),false);
 assert.equal(canMarkNoShow({...appointment,duration:NaN},end),false);
});
test('No-show is a closed historical outcome that cannot be upcoming, completed again, or reserve a booking slot',()=>{
 const row={...appointment,status:'no-show'};
 assert.equal(isClosedAppointment(row),true);assert.equal(isUpcomingAppointment(row,start-1),false);assert.equal(canCompleteAppointment(row,end),false);
 assert.equal(slotAvailability({...appointment,id:'new'},scheduleDefaults,[row],{now:start-1}).available,true);
});
