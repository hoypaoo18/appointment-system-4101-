import { useEffect, useRef } from 'react';
import { getSessionEpoch, requestJson } from '../api';

// A response belongs to both the session and the screen that initiated it.
export function useRequestScope() {
  const scope=useRef({controller:new AbortController(),epoch:getSessionEpoch()});
  useEffect(()=>{
    if(scope.current.controller.signal.aborted)scope.current={controller:new AbortController(),epoch:getSessionEpoch()};
    const current=scope.current;
    return()=>current.controller.abort();
  },[]);
  const active=()=>!scope.current.controller.signal.aborted&&scope.current.epoch===getSessionEpoch();
  const request=async<T=any>(url:string,init:RequestInit={})=>{
    if(!active())throw new DOMException('Request cancelled','AbortError');
    const data=await requestJson<T>(url,{...init,signal:scope.current.controller.signal});
    if(!active())throw new DOMException('Request cancelled','AbortError');
    return data;
  };
  return {request,active};
}
