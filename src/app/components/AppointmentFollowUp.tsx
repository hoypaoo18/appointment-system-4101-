import {useRef,useState} from 'react';
import {AlertCircle,UserX} from 'lucide-react';
import {appointmentFollowUp,canMarkNoShow,compareAppointmentStarts,type SchedulingAppointment} from '../../../shared/appointment-rules.mjs';
import {formatBusinessDate} from '../../../shared/date-time.mjs';
import {useCurrentTime} from '../hooks/useCurrentTime';
import {AccessibleDialog} from './AccessibleDialog';

type Appointment=SchedulingAppointment&{id:string;clientName:string;purpose:string};
export function FollowUpBadge({appointment,now}:{appointment:SchedulingAppointment;now:number}){
 const state=appointmentFollowUp(appointment,now);
 return state?<span className="inline-flex rounded-full border border-amber-200 bg-amber-50 px-2 py-0.5 text-xs text-amber-800">{state==='past-due'?'Past due':'Awaiting completion'}</span>:null;
}
export function FollowUpNotice({appointment,role,now}:{appointment:SchedulingAppointment;role:string;now:number}){
 const state=appointmentFollowUp(appointment,now);if(!state)return null;
 const message=state==='past-due'
  ? role==='client'?'This request has passed its start time and can no longer be approved. Contact the office to reschedule or close it.':'The request has passed its start time. An Assistant can reschedule or cancel it; the assigned Executive or an Admin can decline it.'
  :role==='assistant'?'The scheduled meeting has ended. Confirm whether it took place: mark Completed, record a No-show, or reschedule/cancel it with a reason.':'The scheduled meeting has ended and is awaiting an outcome from the Assistant. Contact the office if the meeting did not take place.';
 return <div role="note" className="mb-5 rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900"><strong>{state==='past-due'?'Past due request':'Awaiting completion'}</strong><p className="mt-1">{message}</p></div>;
}
export function AppointmentFollowUpPanel({appointments,role,now,onViewDetail}:{appointments:Appointment[];role:string;now:number;onViewDetail:(id:string)=>void}){
 const followUps=appointments.filter(row=>appointmentFollowUp(row,now)).sort(compareAppointmentStarts);
 if(!followUps.length)return null;
 const overdue=followUps.filter(row=>appointmentFollowUp(row,now)==='past-due').length;
 return <section className="ui-surface rounded-2xl p-4 sm:p-5 space-y-4" aria-label="Appointments needing attention">
  <div className="flex flex-wrap items-start justify-between gap-3"><div><h2 className="font-semibold text-slate-900 flex items-center gap-2"><AlertCircle className="w-4 h-4 text-amber-600"/>Appointments needing attention</h2><p className="mt-1 text-xs text-slate-600">{overdue} past due requests · {followUps.length-overdue} awaiting completion</p></div><span className="text-xs text-slate-500">Times use Asia/Manila</span></div>
  <p className="text-sm text-slate-600">{role==='client'?'These appointments need an update from the office. Your original schedule and record are preserved.':'Review past due requests and record the outcomes of meetings that have ended. Use the Past due and Awaiting completion filters in Appointments to see the full lists.'}</p>
  <div className="divide-y divide-slate-100">{followUps.slice(0,5).map(row=><button key={row.id} onClick={()=>onViewDetail(row.id)} className="w-full flex flex-wrap items-center justify-between gap-3 py-3 text-left rounded-lg hover:bg-slate-50"><div className="min-w-0 flex-1"><span className="block font-medium text-sm break-words">{row.purpose}</span><span className="block text-xs text-slate-500 break-words">{row.clientName} · {formatBusinessDate(row.date)} at {row.startTime}</span></div><FollowUpBadge appointment={row} now={now}/></button>)}</div>
  {followUps.length>5&&<p className="text-xs text-slate-500">Showing 5 of {followUps.length}. All entries are available in the appointment filters.</p>}
 </section>;
}
export function NoShowModal({appointment,onConfirm,onClose}:{appointment:Appointment;onConfirm:(id:string,reason:string)=>Promise<void>;onClose:()=>void}){
 const [reason,setReason]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState(''),busyRef=useRef(false);
 const now=useCurrentTime(1000),eligible=canMarkNoShow(appointment,now);
 const close=()=>{if(!busyRef.current)onClose();};
 async function save(){
  if(busyRef.current||!eligible||!reason.trim())return;
  busyRef.current=true;setBusy(true);setError('');
  try{await onConfirm(appointment.id,reason.trim());}catch(cause){setError(cause instanceof Error?cause.message:'Unable to record the no-show.');}
  finally{busyRef.current=false;setBusy(false);}
 }
 return <AccessibleDialog title="Record No-show" onClose={close}><div className="absolute inset-0 bg-slate-900/40" onClick={close}/><div className="relative ui-surface rounded-2xl w-full max-w-md p-6 space-y-4">
  <h2 className="font-semibold text-lg flex items-center gap-2"><UserX className="w-5 h-5 text-rose-600"/>Record No-show</h2>
  <p className="text-sm text-slate-600">Confirm that <strong>{appointment.clientName}</strong> did not attend <strong>{appointment.purpose}</strong>. This closes the appointment and preserves its schedule and history.</p>
  <p className="text-xs text-slate-500">{formatBusinessDate(appointment.date)} at {appointment.startTime} (Asia/Manila)</p>
  {!eligible&&<p role="alert" className="text-sm text-amber-800">Only confirmed or rescheduled appointments can be marked No-show after their scheduled end time.</p>}
  <label className="block text-sm font-medium">No-show reason / notes<textarea disabled={busy} maxLength={2000} required value={reason} onChange={e=>setReason(e.target.value)} className="ui-input block w-full rounded-xl p-3 mt-2 h-24 resize-y" placeholder="Describe the missed attendance and any follow-up."/></label>
  {error&&<p role="alert" className="text-sm text-red-700">{error}</p>}
  <div className="flex flex-wrap justify-end gap-3"><button disabled={busy} onClick={close} className="ui-button-secondary px-4 py-2 rounded-xl">Keep appointment</button><button disabled={busy||!eligible||!reason.trim()} onClick={()=>void save()} className="rounded-xl bg-rose-600 text-white px-4 py-2 disabled:opacity-50">{busy?'Recording...':'Confirm No-show'}</button></div>
 </div></AccessibleDialog>;
}
