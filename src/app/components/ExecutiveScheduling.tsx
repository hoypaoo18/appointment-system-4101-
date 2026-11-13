import { ApiError,requestJson } from '../api';
import { canApproveAppointment } from '../../../shared/appointment-rules.mjs';
import { useCurrentTime } from '../hooks/useCurrentTime';
import { useNavigationGuard,useUnsavedChanges } from './UnsavedChanges';
import { useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { CalendarDays, Trash2 } from 'lucide-react';
type Policy={revision:number;workingDays:number[];startTime:string;endTime:string;bufferMinutes:number;requireApproval:boolean;breaks:{startTime:string;endTime:string}[];unavailableDates:string[]};
type Schedule={id:string;name:string;policy:Policy};
export function ExecutiveScheduling({user}:{user:{role:string;executiveId?:string|null}}){
 const guard=useNavigationGuard(),busyRef=useRef(false);
 const [saveError,setSaveError]=useState('');
 const [conflict,setConflict]=useState(false);
 const [rows,setRows]=useState<Schedule[]>([]),[selected,setSelected]=useState(''),[policy,setPolicy]=useState<Policy|null>(null),[busy,setBusy]=useState(false),[error,setError]=useState('');
 const signature=(value:Policy|null|undefined)=>{if(!value)return '';const {revision,...fields}=value;return JSON.stringify({...fields,workingDays:[...value.workingDays].sort(),unavailableDates:[...value.unavailableDates].sort()});};
 const dirty=!!policy&&signature(policy)!==signature(rows.find(row=>row.id===selected)?.policy);
 useUnsavedChanges(dirty,busy);
 async function load(signal?:AbortSignal){try{const d=await requestJson('/api/executive-schedules',{signal});const rows:Schedule[]=d.schedules.filter((s:Schedule)=>user.role==='admin'||s.id===user.executiveId);setRows(rows);const row=rows.find(row=>row.id===selected)||rows[0];if(row){setSelected(row.id);setPolicy(row.policy);}setError('');setConflict(false);}catch(cause){if(!signal?.aborted)setError(cause instanceof Error?cause.message:'Unable to load schedules.');}}
 useEffect(()=>{const controller=new AbortController();void load(controller.signal);return()=>controller.abort();},[user.role,user.executiveId]);
 if(!['executive','admin'].includes(user.role))return null;
 const field='ui-input border border-slate-200 rounded-lg px-3 py-2 text-sm w-full';
 async function save(){
  if(busyRef.current||conflict||!policy)return;busyRef.current=true;setBusy(true);setSaveError('');const attempted=structuredClone(policy),id=selected;
  const accept=(saved:Policy)=>{setRows(rows=>rows.map(row=>row.id===id?{...row,policy:saved}:row));setPolicy(saved);toast.success('Executive schedule saved');};
  try{const d=await requestJson('/api/executive-schedules/'+id,{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify(attempted)});accept(d.policy);}
  catch(cause){
    let message=cause instanceof Error?cause.message:'Unable to save availability.';
    if(cause instanceof ApiError&&cause.status===409){setConflict(true);}
    if(cause instanceof ApiError&&cause.uncertain){
      try{const d=await requestJson('/api/executive-schedules');const saved=d.schedules.find((row:Schedule)=>row.id===id)?.policy;if(saved?.revision===attempted.revision+1&&signature(saved)===signature(attempted)){accept(saved);return;}setConflict(true);message='The change was not confirmed. Load the latest saved availability and review it before editing again.';}
      catch{message='The save result is uncertain. Reload saved availability before another submission.';setError(message);}
    }
    setSaveError(message);
  }finally{busyRef.current=false;setBusy(false);}
 }
 return <section className="availability-panel ui-surface">
  <div className="section-card-header"><CalendarDays className="w-4 h-4 text-blue-600"/><div><h2>Executive availability</h2><p>Manage working hours, breaks and unavailable dates.</p></div></div>
  {saveError&&<p role="alert" className="panel-message text-red-700">{saveError}</p>}
  {conflict&&<p className="panel-message"><button disabled={busy} className="underline" onClick={()=>guard(()=>{setPolicy(null);setConflict(false);setSaveError('');void load();})}>Load latest saved availability</button> — Your draft is kept until you choose to discard it.</p>}
  {error&&<p role="alert" className="panel-message">{error} <button className="underline" onClick={()=>guard(()=>void load())}>Retry</button></p>}
  {!error&&!policy&&<p role="status" className="panel-message">Loading schedules…</p>}
  {policy&&<fieldset disabled={busy||!!error} className="availability-form">
   <div className="availability-basics">
    <label className="availability-executive">Executive<select aria-label="Executive" className={field} value={selected} onChange={e=>{const id=e.target.value;guard(()=>{setSelected(id);setPolicy(rows.find(s=>s.id===id)!.policy);setSaveError('');setConflict(false);});}}>{rows.map(s=><option key={s.id} value={s.id}>{s.name}</option>)}</select></label>
    <p className="availability-timezone">All times use Asia/Manila.</p>
   </div>
   <div className="availability-section">
    <p className="field-group-title">Working days</p>
    <div className="availability-days">{['Sun','Mon','Tue','Wed','Thu','Fri','Sat'].map((d,i)=><label key={d}><input type="checkbox" checked={policy.workingDays.includes(i)} onChange={e=>setPolicy({...policy,workingDays:e.target.checked?[...policy.workingDays,i]:policy.workingDays.filter(v=>v!==i)})}/><span>{d}</span></label>)}</div>
   </div>
   <div className="availability-hours">
    <label>Start time<input className={field} type="time" value={policy.startTime} onChange={e=>setPolicy({...policy,startTime:e.target.value})}/></label>
    <label>End time<input className={field} type="time" value={policy.endTime} onChange={e=>setPolicy({...policy,endTime:e.target.value})}/></label>
    <label>Buffer (minutes)<input className={field} type="number" min={0} max={120} value={policy.bufferMinutes} onChange={e=>setPolicy({...policy,bufferMinutes:Number(e.target.value)})}/></label>
   </div>
   <label className="approval-option"><input type="checkbox" checked={policy.requireApproval} onChange={e=>setPolicy({...policy,requireApproval:e.target.checked})}/><span><strong>Require approval for staff bookings</strong><span>Client bookings always require approval. Enable this to also require approval for new and rescheduled staff bookings.</span></span></label>
   <div className="availability-exceptions">
    <section className="availability-exception">
     <div className="exception-heading"><h3>Daily breaks</h3><span>{policy.breaks.length}</span></div>
     {!policy.breaks.length&&<p className="exception-empty">No daily breaks added.</p>}
     <div className="exception-rows">{policy.breaks.map((b,i)=><div key={i} className="break-row">
      <label>Start<input aria-label={'Break '+(i+1)+' start'} className={field} type="time" value={b.startTime} onChange={e=>setPolicy({...policy,breaks:policy.breaks.map((v,n)=>n===i?{...v,startTime:e.target.value}:v)})}/></label>
      <label>End<input aria-label={'Break '+(i+1)+' end'} className={field} type="time" value={b.endTime} onChange={e=>setPolicy({...policy,breaks:policy.breaks.map((v,n)=>n===i?{...v,endTime:e.target.value}:v)})}/></label>
      <button className="exception-remove" type="button" aria-label={'Remove break '+(i+1)} onClick={()=>setPolicy({...policy,breaks:policy.breaks.filter((_,n)=>n!==i)})}><Trash2 className="w-4 h-4"/></button>
     </div>)}</div>
     <button className="exception-add" type="button" disabled={policy.breaks.length>=10} onClick={()=>setPolicy({...policy,breaks:[...policy.breaks,{startTime:'12:00',endTime:'13:00'}]})}>+ Add break</button>
    </section>
    <section className="availability-exception">
     <div className="exception-heading"><h3>Unavailable dates</h3><span>{policy.unavailableDates.length}</span></div>
     {!policy.unavailableDates.length&&<p className="exception-empty">Add leave dates or holidays.</p>}
     <div className="exception-rows">{policy.unavailableDates.map((d,i)=><div className="date-row" key={i}>
      <label>Date<input className={field} aria-label={'Unavailable date '+(i+1)} type="date" value={d} onChange={e=>setPolicy({...policy,unavailableDates:policy.unavailableDates.map((v,n)=>n===i?e.target.value:v)})}/></label>
      <button className="exception-remove" type="button" aria-label={'Remove unavailable date '+(i+1)} onClick={()=>setPolicy({...policy,unavailableDates:policy.unavailableDates.filter((_,n)=>n!==i)})}><Trash2 className="w-4 h-4"/></button>
     </div>)}</div>
     <button className="exception-add" type="button" disabled={policy.unavailableDates.length>=366} onClick={()=>setPolicy({...policy,unavailableDates:[...policy.unavailableDates,'']})}>+ Add date</button>
    </section>
   </div>
   <div className="availability-footer"><p>Existing bookings must still fit the new schedule.</p><button disabled={!dirty||conflict} onClick={()=>void save()} className="ui-button-primary px-4 py-2.5 rounded-lg text-sm font-medium">{busy?'Saving…':'Save availability'}</button></div>
  </fieldset>}
 </section>;
}
export function ApprovalControls({appointment,user,onDone}:{appointment:{id:string;status:string;executiveId:string;updatedAt:string;date:string;startTime:string};user:{role:string;executiveId?:string|null};onDone:()=>void|Promise<boolean>}){
 const [reason,setReason]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState(''),[needsReview,setNeedsReview]=useState(false),busyRef=useRef(false);
 const now=useCurrentTime(1000),canApprove=canApproveAppointment(appointment,now);
 if(appointment.status!=='pending'||!(user.role==='admin'||user.role==='executive'&&user.executiveId===appointment.executiveId))return null;
 async function checkResult(action?:string){
   const data=await requestJson('/api/state');const saved=data.appointments.find((row:{id:string})=>row.id===appointment.id);
   if(await onDone()===false)throw Error('Unable to refresh the appointment. Please retry.');setNeedsReview(false);
   if(saved&&action&&(action==='approve'?saved.status==='confirmed':saved.status==='cancelled')){setError('');toast.success('The appointment result was verified from the saved record.');return true;}
   setError('Latest appointment loaded. Review its status and schedule before trying again.');return false;
 }
 async function decide(action:string){
  if(busyRef.current||needsReview)return;busyRef.current=true;setBusy(true);setError('');
  try{await requestJson(`/api/appointments/${appointment.id}/${action}`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({updatedAt:appointment.updatedAt,reason})});toast.success(action==='approve'?'Appointment approved':'Appointment declined');if(await onDone()===false){setNeedsReview(true);setError('The decision was saved. Refresh the saved appointment before another action.');}}
  catch(cause){
   if(cause instanceof ApiError&&cause.uncertain){setNeedsReview(true);try{if(await checkResult(action))return;}catch{setError('The decision result is uncertain. Check the saved appointment before trying again.');}}
   else setError(cause instanceof Error?cause.message:'Unable to decide this request.');
  }finally{busyRef.current=false;setBusy(false);}
 }
 return <section className="rounded-2xl border border-amber-200 bg-amber-50 p-4 space-y-3"><h2 className="font-semibold">Approval required</h2>
 {!canApprove&&<p role="alert" className="text-sm text-amber-900">This appointment has already started. Ask the Assistant to reschedule it to a future time, or decline the request.</p>}
 {error&&<p role="alert" className="text-sm text-red-700">{error}</p>}
 {needsReview&&<button disabled={busy} className="underline text-sm" onClick={()=>{setBusy(true);void checkResult().catch(()=>setError('Unable to verify the saved appointment. Please retry.')).finally(()=>setBusy(false));}}>Check saved appointment</button>}
 <label className="block text-sm">Reason for declining<input disabled={busy} maxLength={2000} value={reason} onChange={e=>setReason(e.target.value)} className="ui-input block w-full rounded-lg border p-2"/></label>
 <div className="flex flex-wrap gap-3"><button disabled={busy||needsReview||!canApprove} onClick={()=>void decide('approve')} className="rounded-xl bg-emerald-600 text-white px-4 py-2 disabled:opacity-50">{busy?'Processing...':'Approve'}</button><button disabled={busy||needsReview||!reason.trim()} onClick={()=>void decide('decline')} className="rounded-xl bg-red-600 text-white px-4 py-2 disabled:opacity-50">Decline</button></div></section>;
}
