import {useEffect,useRef,useState} from 'react';
import {useApp} from '../app/AppContext';
import {Button} from '../components/Ui';
import {ArenaInviteHost} from './ArenaInvitations';
import {api,ApiError} from '../services/api';

type Snapshot={
 code:string; state:string; revision:number; readyEpoch:number; owner:boolean; ready:boolean;
 memberCount:number; legacyBusy?:boolean; readyCount?:number; matchId:string|null; matchState?:string; lastFinishedMatchId?:string|null; round:number|null; generation:number|null;
 phase:string|null; deadline:number|null; targetRounds:number|null; canPlay:boolean; canStart?:boolean; canResume?:boolean; serverNow?:number;
};
type Received={value:Snapshot;receivedAt:number};
type Props={code:string;onBack:()=>void;onPlay?:(matchId:string,generation:number,results?:boolean)=>void;onRoomState?:(state:{matchId:string|null;generation:number|null;phase:string|null})=>void};
type RoundAction='open'|'resume'|'next'|'finish';
type LobbyProblem=number|'QUESTION_BANK_UNAVAILABLE';

export function MatchLobby(props:Props){
 return <LobbyView key={props.code} {...props}/>;
}
export default MatchLobby;

function LobbyView({code,onBack,onPlay,onRoomState}:Props){
 const {state}=useApp();
 const el=state.locale==='el';
 const t=(gr:string,en:string)=>el?gr:en;
 const [snapshot,setSnapshot]=useState<Received|null>(null);
 const [now,setNow]=useState(Date.now);
 const [problem,setProblem]=useState<LobbyProblem|null>(null);
 const [busy,setBusy]=useState(false);
 const [readOnly,setReadOnly]=useState(false);
 const [online,setOnline]=useState(navigator.onLine);
 const [attempt,setAttempt]=useState(0);
 const writing=useRef(false);
 const updateOrder=useRef(0);
 const retryOperation=useRef<{key:string;id:string}|null>(null);
 const wakeAt=useRef(0);
 const readOnlyUntil=useRef(0);
 const eligibleMember=useRef(false);
 const root='v8/arena-lobbies/'+encodeURIComponent(code);

 function accept(value:Snapshot|null,order:number){
  if(order!==updateOrder.current)return;
  if(!value||typeof value.code!=='string'||value.code.toUpperCase()!==code.trim().toUpperCase()||!Number.isSafeInteger(value.revision)){
   eligibleMember.current=false;setProblem(404);return;
  }
  eligibleMember.current=true;
  const receivedAt=Date.now();
  setNow(receivedAt);
  setSnapshot(previous=>previous&&previous.value.revision>value.revision?previous:{value:{...value,owner:Boolean(value.owner),ready:Boolean(value.ready),canPlay:Boolean(value.canPlay)},receivedAt});
  setProblem(null);
 }

 useEffect(()=>{
  let stopped=false,requesting=false,failures=0,timer=0,leaseDue=0,dirtyAt=0,terminal=false;
  let socket:WebSocket|null=null,socketTimer=0,socketFailures=0;
  const foreground=()=>!stopped&&!terminal&&!document.hidden&&navigator.onLine;
  const disconnect=()=>{
   window.clearTimeout(socketTimer);socketTimer=0;
   const old=socket;socket=null;
   if(old)old.close();
  };
  const queue=()=>{
   window.clearTimeout(timer);
   if(!foreground())return;
   const current=Date.now();
   const next=dirtyAt?Math.min(leaseDue,dirtyAt):leaseDue;
   timer=window.setTimeout(read,Math.max(next,wakeAt.current,writing.current?current+100:0)-current);
  };
  function connect(){
   if(!foreground()||!eligibleMember.current||socket||socketTimer||typeof WebSocket==='undefined')return;
   const url=new URL('/api/'+root+'/events',window.location.href);
   url.protocol=url.protocol==='https:'?'wss:':'ws:';
   let ws:WebSocket;
   try{ws=new WebSocket(url);}catch{return;}
   socket=ws;
   ws.onmessage=event=>{
    if(socket!==ws||!foreground()||typeof event.data!=='string'||event.data.length>150)return;
    try{
     const m=JSON.parse(event.data);
     if(m?.version===1&&m.kind==='lobby-dirty'&&m.code===code.toLowerCase()){
      socketFailures=0;if(!dirtyAt)dirtyAt=Date.now()+100;queue();
     }
    }catch{/* An invalid frame never changes the authenticated snapshot. */}
   };
   ws.onclose=()=>{
    if(socket!==ws)return;
    socket=null;
    if(!foreground())return;
    socketTimer=window.setTimeout(()=>{socketTimer=0;connect()},Math.min(30000,1000*2**Math.min(5,socketFailures++))+Math.random()*250);
   };
  }
  async function read(){
   if(!foreground()||requesting)return;
   if(writing.current||Date.now()<wakeAt.current){queue();return;}
   requesting=true;
   const order=++updateOrder.current;
   const isLease=Date.now()>=leaseDue;
   dirtyAt=0;
   try{
    const wasMember=eligibleMember.current;
    // Socket notices trigger read-only snapshots, never presence writes. The existing
    // independent heartbeat maintains authenticated leases and is the repair path.
    const writeLease=wasMember&&isLease&&Date.now()>=readOnlyUntil.current;
    let r:Snapshot|null;
    if(writeLease){
     try{
      r=await api<Snapshot|null>(root+'/presence',{});
      if(!stopped&&order===updateOrder.current){readOnlyUntil.current=0;setReadOnly(false);}
     }catch(error){
      if(!(error instanceof ApiError)||error.code!=='MULTIPLAYER_READ_ONLY')throw error;
      if(!stopped&&order===updateOrder.current){readOnlyUntil.current=Date.now()+Math.max(30000,error.retryAfterMs??60000);setReadOnly(true);}
      if(!foreground()||order!==updateOrder.current)return;
      r=await api<Snapshot|null>(root);
     }
    }else r=await api<Snapshot|null>(root);
    if(!stopped&&order===updateOrder.current){
     failures=0;accept(r,order);terminal=!r;
     if(isLease)leaseDue=Date.now()+(wasMember?30000:0);
     if(eligibleMember.current)connect();
    }
   }catch(error){
    if(!stopped&&order===updateOrder.current){
     const status=error instanceof ApiError?error.status:0;
     setProblem(status);
     terminal=[401,403,404,410].includes(status);
     if(terminal){eligibleMember.current=false;disconnect();}
     failures++;
     if(error instanceof ApiError&&error.retryAfterMs!==undefined)
      wakeAt.current=Math.max(wakeAt.current,Date.now()+error.retryAfterMs);
     leaseDue=Date.now()+Math.min(120000,30000*2**Math.min(2,failures));
    }
   }finally{
    requesting=false;queue();
   }
  }
  function reconnect(){
   setOnline(navigator.onLine);
   if(document.hidden||!navigator.onLine){window.clearTimeout(timer);disconnect();}
   else{leaseDue=0;socketFailures=0;void read()}
  }
  window.addEventListener('online',reconnect);
  window.addEventListener('offline',reconnect);
  document.addEventListener('visibilitychange',reconnect);
  reconnect();
  return()=>{stopped=true;disconnect();window.clearTimeout(timer);window.removeEventListener('online',reconnect);window.removeEventListener('offline',reconnect);document.removeEventListener('visibilitychange',reconnect)};
 },[code,root,attempt]);

 const value=snapshot?.value;
 useEffect(()=>{if(value)onRoomState?.({matchId:value.matchId,generation:value.generation,phase:value.phase});},[value,onRoomState]);
 const deadline=value?.phase==='open'&&typeof value.deadline==='number'?value.deadline:null;
 useEffect(()=>{
  if(deadline===null)return;
  const timer=window.setInterval(()=>{if(!document.hidden)setNow(Date.now())},500);
  return()=>window.clearInterval(timer);
 },[deadline]);
 const offset=snapshot&&typeof value?.serverNow==='number'?value.serverNow-snapshot.receivedAt:0;
 const seconds=deadline===null?null:Math.max(0,Math.ceil((deadline-now-offset)/1000));
 const finished=value?.matchState==='finished'||value?.matchState==='abandoned'||value?.phase==='sealed'||value?.phase==='finished'||Boolean(!value?.matchId&&value?.lastFinishedMatchId);
 const closed=value?.state==='closed'||value?.state==='archived';
 const roundAction:RoundAction|null=value?.phase==='paused'?'resume':value?.phase==='review'&&typeof value.targetRounds==='number'?(value.round===value.targetRounds?'finish':'next'):value?.matchId&&(value.phase==='pending'||value.phase==='waiting'||value.round===0)?'open':null;
 const synchronized=online&&problem===null;
 const canWrite=synchronized&&!readOnly;
 const resultMatchId=value?.lastFinishedMatchId??(finished?value?.matchId:null);

 async function submit(action:'join'|'ready'|'rematch'|RoundAction){
  if(readOnly||writing.current||!navigator.onLine||Date.now()<wakeAt.current)return;
  const body:Record<string,string|number>={};
  if(action==='ready'){
   if(!value)return;
   body.epoch=value.readyEpoch;
  }else if(action==='rematch'){
   if(!value)return;
   body.revision=value.revision;
  }else if(action!=='join'){
   if(!value?.matchId)return;
   Object.assign(body,{action,matchId:value.matchId,round:value.round??0,generation:value.generation??0});
  }
  if(action==='rematch'||'action' in body){
   const key=JSON.stringify([action,body]);
   if(retryOperation.current?.key!==key)retryOperation.current={key,id:crypto.randomUUID()};
   body.operationId=retryOperation.current.id;
  }
  const endpoint=action==='join'||action==='ready'||action==='rematch'?action:'round';
  writing.current=true;setBusy(true);
  const order=++updateOrder.current;
  try{
   const next=await api<Snapshot|null>(root+'/'+endpoint,body);
   retryOperation.current=null;
   accept(next,order);
   if(action==='join'&&eligibleMember.current)setAttempt(a=>a+1);
  }catch(error){
   if(error instanceof ApiError){
    if(error.code==='MULTIPLAYER_READ_ONLY'){
     readOnlyUntil.current=Date.now()+Math.max(30000,error.retryAfterMs??60000);
     setReadOnly(true);setProblem(null);return;
    }
    if(error.status>=400&&error.status<500&&error.status!==429)retryOperation.current=null;
    if(error.retryAfterMs!==undefined)wakeAt.current=Math.max(wakeAt.current,Date.now()+error.retryAfterMs);
    setProblem(error.code==='QUESTION_BANK_UNAVAILABLE'?'QUESTION_BANK_UNAVAILABLE':error.status);
   }else setProblem(0);
  }finally{writing.current=false;setBusy(false)}
 }

 function failure(status:LobbyProblem){
  if(status==='QUESTION_BANK_UNAVAILABLE')return t('Δεν υπάρχει διαθέσιμη ερώτηση για αυτή την ενέργεια. Η εξέλιξη του αγώνα δεν άλλαξε.','No eligible question is available for this action. Match progress is unchanged.');
  if(status===401)return t('Η συνεδρία δεν αναγνωρίστηκε. Άνοιξε ξανά την εφαρμογή με το ίδιο προφίλ.','Your session was not recognized. Reopen the app with your existing profile.');
  if(status===403||status===404)return t('Δεν είναι διαθέσιμη η προβολή του δωματίου. Έλεγξε τον κωδικό και δοκίμασε είσοδο.','The room view is unavailable. Check the code and try joining.');
  if(status===410)return t('Το δωμάτιο δεν είναι πλέον διαθέσιμο. Το ιστορικό σου παραμένει στο προφίλ σου.','This room is no longer available. Your history remains in your profile.');
  if(status===409)return t('Η κατάσταση του δωματίου άλλαξε ή δεν πληρούνται ακόμη οι προϋποθέσεις. Ενημέρωσε την προβολή.','The room changed or the requirements are not yet met. Refresh the room view.');
  if(status===429||status===503)return t('Προσωρινός περιορισμός. Ο συγχρονισμός θα δοκιμαστεί ξανά.','Temporarily limited. Synchronization will retry.');
  return t('Δεν ενημερώθηκε το δωμάτιο. Η εφαρμογή δεν θα δημιουργήσει άλλο δωμάτιο.','The room could not be refreshed. The app will not create another room.');
 }

 return <main className="practice-page">
  <header className="page-heading"><div><p className="eyebrow">{t('ΠΟΛΛΟΙ ΠΑΙΚΤΕΣ','MULTIPLAYER')}</p>
   <h1>{t('Δωμάτιο','Room')} <code>{value?.code??code}</code></h1>
   <p>{t('Ο ίδιος κωδικός ισχύει και για τον επόμενο αγώνα.','The same code works for the next match.')}</p></div>
   <Button variant="ghost" onClick={onBack}>{t('Πίσω','Back')}</Button></header>
  {!online&&<p role="status">{t('Εκτός σύνδεσης. Θα ανακτηθεί το ίδιο δωμάτιο μόλις επιστρέψει το δίκτυο.','Offline. The same room will be restored when your network returns.')}</p>}
  {readOnly&&<p role="status">{t('Η προβολή του δωματίου είναι διαθέσιμη. Οι ενέργειες αγώνα έχουν προσωρινά παγώσει.','You can view this room. Match actions are temporarily paused.')}</p>}
  {problem!==null&&<div role="alert" className="field-error"><p>{failure(problem)}</p>
   {(problem===403||problem===404)&&!value&&<Button disabled={busy||!online||readOnly} onClick={()=>void submit('join')}>{t('Είσοδος στο δωμάτιο','Join room')}</Button>}
   <Button variant="secondary" disabled={busy||!online} onClick={()=>setAttempt(a=>a+1)}>{t('Ενημέρωση προβολής','Refresh room view')}</Button></div>}
  {!value&&problem===null&&online&&<p role="status">{t('Ανάκτηση δωματίου…','Restoring room…')}</p>}
  {value&&<section className="question-card" aria-busy={busy}>
   <p>{t('Εγγεγραμμένα μέλη','Registered members')}: {value.memberCount}{typeof value.readyCount==='number'&&<> · {t('Έτοιμοι τώρα','Ready now')}: {value.readyCount}</>}</p>
   {value.memberCount>=25&&<p>{t('Όριο 25 εγγεγραμμένων μελών. Η αποσύνδεση δεν ελευθερώνει θέση. Τα υπάρχοντα μέλη μπορούν να επιστρέψουν.','The room is limited to 25 registered members. Disconnecting does not free a place. Existing members can rejoin.')}</p>}
   {closed?<p role="status">{t('Το δωμάτιο έχει κλείσει.','The room is closed.')}</p>:<>
    {value.legacyBusy?<><h2>{t('Υπάρχει ενεργός προηγούμενος αγώνας','An earlier match is active')}</h2><p>{t('Ο παλιός αγώνας συνεχίζεται χωρίς αλλαγές. Ο νέος αγώνας μπορεί να ξεκινήσει όταν ολοκληρωθεί.','The earlier match continues unchanged. Start a new match once it finishes.')}</p></>:finished?<><h2>{t('Ο αγώνας ολοκληρώθηκε','Match complete')}</h2><p>{t('Το δωμάτιο παραμένει ανοιχτό. Ο επόμενος αγώνας δεν αλλάζει τα προηγούμενα αποτελέσματα.','The room stays open. The next match does not change earlier results.')}</p></>
     :value.phase==='paused'?<><h2>{t('Ο γύρος είναι σε παύση','Round paused')}</h2><p>{t('Δεν καταχωρήθηκαν απαντήσεις. Δηλώστε ετοιμότητα για να συνεχιστεί ο ίδιος γύρος.','No answers were recorded. Mark yourself ready to resume the same round.')}</p></>
     :value.phase==='review'?<><h2>{t('Ανασκόπηση γύρου','Round review')}</h2><p>{t('Η υποβολή έχει κλείσει.','Submissions are closed.')}</p></>
     :value.phase==='open'?<><h2>{t('Γύρος','Round')} {value.round}</h2>{seconds!==null&&<p role="timer" aria-label={t('Δευτερόλεπτα που απομένουν','Seconds remaining')}>{seconds}</p>}{seconds===0&&<p role="status">{t('Ο χρόνος έληξε. Αναμονή ενημέρωσης από τον διακομιστή.','Time is up. Waiting for the server to update.')}</p>}</>
     :<h2>{t('Αναμονή ετοιμότητας','Waiting for readiness')}</h2>}
    {(!value.matchId||finished||value.phase==='paused')&&<Button variant="secondary" disabled={busy||!canWrite||value.ready} onClick={()=>void submit('ready')}>{value.ready?t('Έχεις δηλώσει ετοιμότητα','You are ready'):t('Είμαι έτοιμος/η','I’m ready')}</Button>}
    {value.owner&&(!value.matchId||finished)&&<Button disabled={busy||!canWrite||!value.canStart} onClick={()=>void submit('rematch')}>{finished?t('Νέος αγώνας στο ίδιο δωμάτιο','New match in this room'):t('Έναρξη αγώνα','Start match')}</Button>}
    {value.owner&&roundAction&&!finished&&<Button disabled={busy||!canWrite||(roundAction==='resume'&&!value.canResume)} onClick={()=>void submit(roundAction)}>{
     roundAction==='resume'?t('Συνέχιση ίδιου γύρου','Resume this round'):roundAction==='open'?t('Άνοιγμα γύρου','Open round'):roundAction==='next'?t('Επόμενος γύρος','Next round'):t('Ολοκλήρωση αγώνα','Finish match')}</Button>}
    {onPlay&&((finished&&resultMatchId)||(!finished&&value.phase==='open'&&seconds!==0&&value.matchId&&value.canPlay))&&<Button variant="secondary" disabled={busy||!synchronized} onClick={()=>{const matchId=finished?resultMatchId:value.matchId;if(matchId)onPlay(matchId,value.generation??0,finished)}}>{finished?t('Προβολή αποτελεσμάτων','View results'):t('Προβολή αγώνα','Open match')}</Button>}
   </>}
  </section>}
  {value?.owner&&!closed&&!value.legacyBusy&&(!value.matchId||finished)&&<ArenaInviteHost code={code} epoch={value.readyEpoch}/>}
 </main>;
}
