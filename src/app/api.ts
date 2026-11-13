export const SESSION_EXPIRED_EVENT='appointment-session-expired';
let sessionEpoch=0;
const sessionRequests=new Set<AbortController>();
export const advanceSessionEpoch=()=>{sessionEpoch++;for(const controller of sessionRequests)controller.abort();};
export const getSessionEpoch=()=>sessionEpoch;
export const isCancelled=(error:unknown)=>error instanceof Error&&error.name==='AbortError';
export class ApiError extends Error {
  status:number;uncertain:boolean;
  constructor(message:string,status=0,uncertain=false){super(message);this.name='ApiError';this.status=status;this.uncertain=uncertain;}
}
export async function requestJson<T=any>(url:string,init:RequestInit={}, {timeoutMs=15000}:{timeoutMs?:number}={}):Promise<T> {
  const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),timeoutMs);
  const cancel=()=>controller.abort();
  init.signal?.addEventListener('abort',cancel,{once:true});if(init.signal?.aborted)controller.abort();
  const method=(init.method||'GET').toUpperCase();
  const mutation=!['GET','HEAD'].includes(method)&&url!=='/api/availability';
  let status=0;
  const epoch=sessionEpoch;
  sessionRequests.add(controller);
  try{
    const response=await fetch(url,{...init,signal:controller.signal});status=response.status;
    if(epoch!==sessionEpoch)throw new DOMException('Session changed','AbortError');
    if(status===401&&url!=='/api/auth/login'&&epoch===sessionEpoch&&typeof window!=='undefined')window.dispatchEvent(new Event(SESSION_EXPIRED_EVENT));
    const data=await response.json();
    if(epoch!==sessionEpoch)throw new DOMException('Session changed','AbortError');
    if(!response.ok)throw new ApiError(data.error||'The request could not be completed.',status,mutation&&status>=500);
    return data as T;
  }catch(error){
    if(epoch!==sessionEpoch)throw new DOMException('Session changed','AbortError');
    if(error instanceof ApiError)throw error;
    if(init.signal?.aborted)throw new DOMException('Request cancelled','AbortError');
    const uncertain=mutation&&(!status||status>=500||status<300);
    throw new ApiError(controller.signal.aborted?'The server took too long to respond. Check the latest saved record before trying again.':'Unable to reach the server or read its response. Check your connection and try again.',status,uncertain);
  }finally{sessionRequests.delete(controller);clearTimeout(timer);init.signal?.removeEventListener('abort',cancel);}
}
