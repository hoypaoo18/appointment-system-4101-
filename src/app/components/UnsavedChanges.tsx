import { createContext,useContext,useEffect,useRef,useState,type ReactNode } from 'react';
import { SESSION_EXPIRED_EVENT } from '../api';
import { toast } from 'sonner';
import { AccessibleDialog } from './AccessibleDialog';
type State={dirty:boolean;busy:boolean};
type Guard={register:(id:symbol,get:()=>State)=>()=>void;run:(action:()=>void)=>void};
const Context=createContext<Guard|null>(null);
export function UnsavedChangesProvider({children}:{children:ReactNode}){
  const entries=useRef(new Map<symbol,()=>State>()),[pending,setPending]=useState<(()=>void)|null>(null);
  const guard=useRef<Guard>({register:(id,get)=>{entries.current.set(id,get);return()=>{entries.current.delete(id);};},run:action=>{
    const states=[...entries.current.values()].map(get=>get());
    if(states.some(state=>state.busy)){toast.info('Please wait for the current request to finish.');return;}
    if(states.some(state=>state.dirty))setPending(()=>action);else action();
  }}).current;
  useEffect(()=>{const clear=()=>setPending(null);window.addEventListener(SESSION_EXPIRED_EVENT,clear);return()=>window.removeEventListener(SESSION_EXPIRED_EVENT,clear);},[]);
  useEffect(()=>{const leave=(event:BeforeUnloadEvent)=>{if([...entries.current.values()].some(get=>{const state=get();return state.dirty||state.busy;})){event.preventDefault();event.returnValue='';}};window.addEventListener('beforeunload',leave);return()=>window.removeEventListener('beforeunload',leave);},[]);
  return <Context.Provider value={guard}>{children}{pending&&<AccessibleDialog title="Discard unsaved changes?" onClose={()=>setPending(null)}><div className="absolute inset-0 bg-slate-900/40" onClick={()=>setPending(null)}/><div className="relative ui-surface rounded-2xl w-full max-w-md p-6 space-y-4"><h2 className="font-semibold text-lg">Discard unsaved changes?</h2><p className="text-sm text-slate-600">Your changes have not been saved. Leaving will discard them.</p><div className="flex flex-wrap justify-end gap-3"><button className="ui-button-secondary rounded-lg px-4 py-2" onClick={()=>setPending(null)}>Keep editing</button><button className="rounded-lg bg-red-600 text-white px-4 py-2" onClick={()=>{const action=pending;setPending(null);action();}}>Discard changes</button></div></div></AccessibleDialog>}</Context.Provider>;
}
export const useNavigationGuard=()=>{const guard=useContext(Context);if(!guard)throw Error('Missing navigation guard');return guard.run;};
export function useUnsavedChanges(dirty:boolean,busy=false){
  const guard=useContext(Context),state=useRef({dirty,busy}),id=useRef(Symbol());state.current={dirty,busy};
  useEffect(()=>guard?.register(id.current,()=>state.current),[guard]);
}
