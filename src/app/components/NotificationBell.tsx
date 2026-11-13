import { useEffect,useRef,useState } from 'react';
import { Bell, X } from 'lucide-react';
import { AccessibleDialog } from './AccessibleDialog';
import { requestJson } from '../api';
import {useRequestScope} from '../hooks/useRequestScope';
import {toast} from 'sonner';
import { formatBusinessTimestamp } from '../../../shared/date-time.mjs';
export type Entry={id:string;title:string;body:string;readAt:string|null;appointmentId:string;timestamp:string};
export type NotificationData={entries:Entry[];unread:number;hasMore?:boolean;nextCursor?:string|null};
export type NotificationBellProps={data:NotificationData;onData:(data:NotificationData)=>void;onSessionExpired:()=>void;onOpenAppointment:(id:string)=>void};
export function NotificationBell({data,onData,onSessionExpired,onOpenAppointment}:NotificationBellProps){
 const [open,setOpen]=useState(false),[filter,setFilter]=useState('all'),[entries,setEntries]=useState<Entry[]>([]),[cursor,setCursor]=useState<string|null>(null),[busy,setBusy]=useState(false),[error,setError]=useState(''),[revision,setRevision]=useState(0);
 const controller=useRef<AbortController|null>(null),sequence=useRef(0),failedCursor=useRef<string|null>(null);
 const {request,active}=useRequestScope(),queue=useRef(Promise.resolve()),queued=useRef(new Set<string>()),failedReads=useRef(new Set<string>());
 const [readCount,setReadCount]=useState(0),[readFailures,setReadFailures]=useState(0);
 const currentFilter=useRef(filter);currentFilter.current=filter;
 const latest=useRef(data);latest.current=data;
 async function page(before:string|null=null){
  controller.current?.abort();const abort=new AbortController();controller.current=abort;const request=++sequence.current;setBusy(true);setError('');failedCursor.current=before;
  try{
   const params=new URLSearchParams({filter});if(before)params.set('before',before);
   const result=await requestJson<NotificationData>('/api/notifications?'+params,{signal:abort.signal});if(request!==sequence.current)return;
   setEntries(previous=>before?[...new Map([...previous,...result.entries].map(entry=>[entry.id,entry])).values()]:result.entries);setCursor(result.nextCursor||null);
   onData({...latest.current,unread:result.unread});
  }catch(cause){if(!abort.signal.aborted&&request===sequence.current)setError(cause instanceof Error?cause.message:'Unable to load notifications.');}
  finally{if(request===sequence.current)setBusy(false);}
 }
 useEffect(()=>{if(open){setEntries([]);setCursor(null);void page();}return()=>{sequence.current++;controller.current?.abort();};},[open,filter,revision]);
 const read=(id?:string)=>{
  const key=id||'*';if(queued.current.has(key)||!active())return;
  queued.current.add(key);setReadCount(queued.current.size);
  queue.current=queue.current.then(async()=>{
   if(!active())return;
   try{
    const result=await request<NotificationData>(id?`/api/notifications/${id}/read`:'/api/notifications/read-all',{method:id?'PUT':'POST',headers:{'Content-Type':'application/json'},body:'{}'});
    sequence.current++;controller.current?.abort();setBusy(false);
    onData(result);const readAt=new Date().toISOString();setEntries(previous=>previous.filter(entry=>currentFilter.current!=='unread'||!!id&&entry.id!==id).map(entry=>!id||entry.id===id?{...entry,readAt}:entry));
    failedReads.current.delete(key);if(!id)failedReads.current.clear();setRevision(value=>value+1);
   }catch(cause){if(active()){failedReads.current.add(key);toast.error('Unable to mark a notification as read. Open Notifications to retry.');}}
   finally{queued.current.delete(key);if(active()){setReadCount(queued.current.size);setReadFailures(failedReads.current.size);}}
  });
 };
 return <>
  <button aria-label={`Notifications${data.unread?`, ${data.unread} unread`:''}`} aria-expanded={open} onClick={()=>setOpen(true)} className="ui-icon-button relative p-2.5 text-slate-500 rounded-lg border border-slate-200 hover:bg-slate-50"><Bell className="w-4 h-4"/>{data.unread>0&&<span className="absolute -top-1 -right-1 bg-blue-600 text-white rounded-full text-[10px] px-1 min-w-4">{data.unread>99?'99+':data.unread}</span>}</button>
  {open&&<AccessibleDialog title="Notifications" onClose={()=>setOpen(false)}><div className="absolute inset-0 bg-slate-900/40" onClick={()=>setOpen(false)}/><div className="ui-surface relative rounded-2xl w-full max-w-lg p-4 sm:p-6">
   <div className="flex justify-between items-center mb-4"><h2 className="font-semibold">Notifications</h2><button className="ui-icon-button rounded-lg" aria-label="Close notifications" onClick={()=>setOpen(false)}><X className="w-5 h-5"/></button></div>
   <div className="flex flex-wrap justify-between gap-3 mb-4"><label className="text-sm">Show <select aria-label="Notification filter" value={filter} onChange={event=>setFilter(event.target.value)} className="ui-input rounded-lg px-3 py-2"><option value="all">All notifications</option><option value="unread">Unread</option></select></label><button className="text-sm text-blue-600 disabled:opacity-50" disabled={!data.unread||busy||readCount>0} onClick={()=>read()}>{readCount?'Updating read status…':'Mark all as read'}</button></div>
   {readFailures>0&&<p role="alert" className="text-red-700 text-sm mb-3">Some read updates were not confirmed. <button disabled={readCount>0} className="underline" onClick={()=>{for(const key of failedReads.current)read(key==='*'?undefined:key);}}>Retry read updates</button></p>}
   {error&&<div role="alert" className="text-red-700 text-sm mb-3"><p>{error}</p><button disabled={busy} onClick={()=>void page(failedCursor.current)} className="underline">Retry notifications</button></div>}
   <div className="max-h-[55vh] overflow-y-auto space-y-2">
    {!entries.length&&!busy&&!error&&<p className="text-sm text-slate-500 py-6">{filter==='unread'?'No unread notifications.':'No notifications yet.'}</p>}
    {entries.map(entry=><button key={entry.id} onClick={()=>{void read(entry.id);onOpenAppointment(entry.appointmentId);setOpen(false);}} className={`block w-full p-3 rounded-xl text-left border ${entry.readAt?'bg-white':'bg-blue-50 border-blue-100'}`}><span className="block text-sm font-medium">{entry.title}</span><span className="block text-xs text-slate-600 mt-1 break-words">{entry.body}</span><span className="block text-xs text-slate-500 mt-1">{formatBusinessTimestamp(entry.timestamp)} | Asia/Manila</span></button>)}
   </div>
   {busy&&<p role="status" className="text-sm text-slate-500 pt-3">Loading notifications...</p>}
   {cursor&&<button disabled={busy} onClick={()=>void page(cursor)} className="ui-button-secondary rounded-lg px-4 py-2 mt-4 text-sm w-full disabled:opacity-50">Load More</button>}
  </div></AccessibleDialog>}
 </>;
}
