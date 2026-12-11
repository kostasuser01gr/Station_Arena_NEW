import {useEffect,useRef,useState} from 'react';
import {useApp} from '../app/AppContext';
import {Button} from '../components/Ui';
import {api,ApiError} from '../services/api';
type Invite={id:string;code:string;inviter:string;createdAt:number;expiresAt:number};
type Inbox={enabled:boolean;items:Invite[]};
type HostView={directory:{id:string;displayName:string}[];stats:{sent:number;pending:number;joined:number;dismissed:number};epoch:number;newInvitations?:number};
const root='v8/arena-invitations';
const dirtyEvent='station-arena:invitations-dirty';
const announce=()=>window.dispatchEvent(new Event(dirtyEvent));

export function ArenaInbox({onJoin}:{onJoin:(code:string)=>void}){
 const {state}=useApp(),el=state.locale==='el',profile=state.profile?.id;
 const t=(gr:string,en:string)=>el?gr:en;
 const [items,setItems]=useState<Invite[]>([]),[open,setOpen]=useState(false),[available,setAvailable]=useState(false),[busy,setBusy]=useState(''),[error,setError]=useState('');
 const previous=useRef(new Set<string>()),scope=useRef(0),refresh=useRef<()=>void>(()=>{});
 useEffect(()=>{
  let stopped=false,inFlight=false,dirty=false,ws:WebSocket|null=null,timer=0,failures=0,readFailures=0,nextAllowed=0;
  const epoch=++scope.current;
  previous.current=new Set();setItems([]);setOpen(false);setAvailable(false);setBusy('');setError('');
  if(!profile)return;
  const active=()=>!stopped&&navigator.onLine&&!document.hidden;
  function clear(){window.clearTimeout(timer);timer=0;}
  function close(){const old=ws;ws=null;old?.close();}
  function schedule(ms:number){clear();if(active())timer=window.setTimeout(()=>void read(),Math.max(ms,nextAllowed-Date.now()));}
  function connect(){
   if(!active()||ws||typeof WebSocket==='undefined')return;
   const url=new URL('/api/'+root+'/events',location.href);url.protocol=url.protocol==='https:'?'wss:':'ws:';
   try{const socket=new WebSocket(url);ws=socket;
    socket.onopen=()=>{if(ws===socket)failures=0};
    socket.onmessage=e=>{if(ws!==socket||typeof e.data!=='string'||e.data.length>100)return;try{const f=JSON.parse(e.data);if(f.version===1&&f.kind==='arena-invitations-dirty'){announce();void read()}}catch{}};
    socket.onclose=()=>{if(ws!==socket)return;ws=null;if(active())schedule(Math.min(60000,2000*2**Math.min(5,failures++)))};
   }catch{schedule(60000)}
  }
  async function read(){
   if(!active())return;if(Date.now()<nextAllowed){schedule(nextAllowed-Date.now());return}if(inFlight){dirty=true;return;}inFlight=true;
   try{
    const result=await api<Inbox>(root);
    if(!active()||epoch!==scope.current)return;
    if(result.enabled!==true||!Array.isArray(result.items)){close();setAvailable(false);setItems([]);nextAllowed=Date.now()+120000;return}
    readFailures=0;nextAllowed=0;
    const next=result.items.filter(x=>/^[a-f0-9]{32}$/.test(x.id)&&/^[a-f0-9]{24}$/.test(x.code));
    if(next.some(x=>!previous.current.has(x.id)))setOpen(true);
    previous.current=new Set(next.map(x=>x.id));setItems(next);setAvailable(true);connect();
   }catch(e){
    if(stopped)return;
    readFailures=Math.min(5,readFailures+1);
    const retry=e instanceof ApiError?e.retryAfterMs??0:0;
    nextAllowed=Date.now()+Math.max(retry,Math.min(300000,15000*2**readFailures));
    if(e instanceof ApiError&&[401,403,404].includes(e.status)){close();setAvailable(false);setItems([]);previous.current=new Set()}
   }finally{
    inFlight=false;
    if(dirty){dirty=false;if(active())schedule(250)}else schedule(nextAllowed>Date.now()?nextAllowed-Date.now():ws?.readyState===WebSocket.OPEN?120000:60000);
   }
  }
  function resume(){if(!active()){clear();close()}else{announce();void read()}}
  refresh.current=()=>void read();
  window.addEventListener('online',resume);window.addEventListener('offline',resume);document.addEventListener('visibilitychange',resume);
  void read();
  return()=>{stopped=true;scope.current++;refresh.current=()=>{};clear();close();window.removeEventListener('online',resume);window.removeEventListener('offline',resume);document.removeEventListener('visibilitychange',resume)};
 },[profile]);
 async function act(item:Invite,action:'accept'|'dismiss'){
  if(busy)return;const epoch=scope.current;setBusy(item.id);setError('');
  try{
   const result=await api<{accepted?:boolean;dismissed?:boolean;code?:string}>(root+'/'+item.id+'/'+action,{});
   if(epoch!==scope.current)return;
   if(action==='accept'&&(!result.accepted||result.code!==item.code))throw Error('Invalid invitation receipt');
   if(action==='dismiss'&&!result.dismissed)throw Error('Invalid dismissal receipt');
   setItems(old=>old.filter(x=>x.id!==item.id));refresh.current();
   if(action==='accept'){setOpen(false);onJoin(item.code)}
  }catch{if(epoch===scope.current){setError(t('Η πρόσκληση δεν είναι πλέον διαθέσιμη ή δεν ολοκληρώθηκε.','The invitation is unavailable or could not be completed.'));refresh.current()}}
  finally{if(epoch===scope.current)setBusy('')}
 }
 if(!available)return null;
 return <section className="settings-card arena-inbox" aria-label={t('Προσκλήσεις Arena','Arena invitations')} style={{margin:'0 0 12px',minWidth:0}}>
  <div className="settings-actions"><Button variant="secondary" aria-expanded={open} onClick={()=>setOpen(x=>!x)}>{t('Προσκλήσεις Arena','Arena invitations')} ({items.length})</Button>{items.length>0&&<span role="status">{t('Νέες προσκλήσεις αγώνα','Match invitations available')}</span>}</div>
  {open&&<div>{!items.length&&<p>{t('Δεν υπάρχουν εκκρεμείς προσκλήσεις.','No pending invitations.')}</p>}{items.map(item=><article key={item.id} className="lobby-card"><h3>{t('Σε προσκαλεί σε αγώνα','You are invited to a match')}</h3><p>{item.inviter}</p><div className="settings-actions"><Button disabled={!!busy} onClick={()=>void act(item,'accept')}>{t('Συμμετοχή','Join match')}</Button><Button variant="secondary" disabled={!!busy} onClick={()=>setOpen(false)}>{t('Αργότερα','Later')}</Button><Button variant="ghost" disabled={!!busy} onClick={()=>void act(item,'dismiss')}>{t('Απόρριψη','Dismiss')}</Button></div></article>)}{error&&<p role="alert">{error}</p>}</div>}
 </section>;
}
export function ArenaInviteHost({code,epoch}:{code:string;epoch:number}){
 const {state}=useApp(),el=state.locale==='el';
 const t=(gr:string,en:string)=>el?gr:en;
 const [view,setView]=useState<HostView|null>(null),[selected,setSelected]=useState<string[]>([]),[audience,setAudience]=useState<'all'|'selected'>('all'),[busy,setBusy]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState('');
 const scope=useRef(0),path=root+'/room/'+code,mutating=useRef(false),generation=useRef(0),refresh=useRef<()=>void>(()=>{});
 useEffect(()=>{
  const e=++scope.current;let stopped=false,running=false,pending=false,timer=0,failures=0,notBefore=0;
  mutating.current=false;setView(null);setSelected([]);setNotice('');setError('');setBusy(false);
  const active=()=>!stopped&&navigator.onLine&&!document.hidden;
  function schedule(ms:number){window.clearTimeout(timer);if(active())timer=window.setTimeout(()=>void load(),Math.max(ms,notBefore-Date.now()));}
  async function load(){
   if(!active())return;
   if(Date.now()<notBefore){schedule(notBefore-Date.now());return}
   if(running||mutating.current){pending=true;schedule(500);return}
   running=true;const stamp=generation.current;
   try{const v=await api<HostView>(path);if(scope.current===e&&stamp===generation.current){setView(v);setSelected(old=>old.filter(id=>v.directory.some(x=>x.id===id)));failures=0;notBefore=0;}}
   catch(err){failures=Math.min(5,failures+1);notBefore=Date.now()+Math.max(err instanceof ApiError?err.retryAfterMs??0:0,Math.min(300000,15000*2**failures));if(scope.current===e&&err instanceof ApiError&&[401,403,404].includes(err.status))setView(null);}
   finally{running=false;if(pending){pending=false;schedule(300)}else schedule(120000);}
  }
  const dirty=()=>schedule(300),resume=()=>{if(active())schedule(300);else window.clearTimeout(timer)};
  refresh.current=dirty;window.addEventListener(dirtyEvent,dirty);window.addEventListener('online',resume);window.addEventListener('offline',resume);document.addEventListener('visibilitychange',resume);
  void load();return()=>{stopped=true;scope.current++;refresh.current=()=>{};window.clearTimeout(timer);window.removeEventListener(dirtyEvent,dirty);window.removeEventListener('online',resume);window.removeEventListener('offline',resume);document.removeEventListener('visibilitychange',resume)};
 },[path,epoch]);
 function reload(){refresh.current()}
 async function send(){
  if(!view||busy||mutating.current)return;const e=scope.current;mutating.current=true;generation.current++;setBusy(true);setError('');setNotice('');
  try{const v=await api<HostView>(path,{audience,epoch:view.epoch,recipients:audience==='all'?[]:selected});if(e===scope.current){setView(v);setNotice(t('Νέες προσκλήσεις: ','New invitations: ')+(v.newInvitations??0));}}
  catch{if(e===scope.current)setError(t('Η αποστολή δεν ολοκληρώθηκε. Δοκίμασε ξανά.','Invitations could not be sent. Retry.'))}
  finally{if(e===scope.current){mutating.current=false;setBusy(false);refresh.current()}}
 }
 return <section className="settings-card" aria-label={t('Αποστολή προσκλήσεων','Send invitations')}>
  <h3>{t('Προσκάλεσε συμμετέχοντες','Invite participants')}</h3><p>{t('Οι προσκλήσεις εμφανίζονται μέσα στην εφαρμογή. Το όνομά σου θα εμφανιστεί στους παραλήπτες.','Invitations appear inside the app. Your name is shown to recipients.')}</p>
  {!view?<Button variant="secondary" onClick={()=>void reload()}>{t('Φόρτωση προσκλήσεων','Load invitations')}</Button>:<>
   <label><input type="radio" name="arena-invite-audience" checked={audience==='all'} onChange={()=>setAudience('all')}/>{t('Όλοι οι επιλέξιμοι συμμετέχοντες','All eligible participants')}</label>
   <label><input type="radio" name="arena-invite-audience" checked={audience==='selected'} onChange={()=>setAudience('selected')}/>{t('Επιλογή συμμετεχόντων','Select participants')}</label>
   {audience==='selected'&&<div>{!view.directory.length&&<p>{t('Δεν υπάρχουν ορατά προφίλ για επιλογή.','No visible profiles to select.')}</p>}{view.directory.map(p=><label key={p.id} className="v8-check"><input type="checkbox" checked={selected.includes(p.id)} onChange={e=>setSelected(old=>e.target.checked?[...old,p.id]:old.filter(x=>x!==p.id))}/>{p.displayName}</label>)}</div>}
   <div className="settings-actions"><Button disabled={busy||(audience==='selected'&&(!selected.length||selected.length>80))} onClick={()=>void send()}>{t('Αποστολή προσκλήσεων','Send invitations')}</Button><Button variant="secondary" disabled={busy} onClick={()=>void reload()}>{t('Ανανέωση κατάστασης','Refresh status')}</Button></div>
   <p role="status">{t('Στάλθηκαν: ','Sent: ')}{view.stats.sent} · {t('Συμμετοχές: ','Joined: ')}{view.stats.joined} · {t('Εκκρεμούν: ','Pending: ')}{view.stats.pending} · {t('Απορρίφθηκαν: ','Dismissed: ')}{view.stats.dismissed}</p>
  </>}{notice&&<p role="status">{notice}</p>}{error&&<p role="alert">{error}</p>}
 </section>;
}
