import {applyDeltas,type RoomEvent} from '../engines/realtime';
import {lastRoomViewed,rememberRoomViewed} from '../services/room-resume';
import {roomFallbackGovernor} from '../services/optional-refresh';
import {useEffect,useRef,useState} from 'react';
import {useApp} from '../app/AppContext';
import {Button,Progress,EmptyState} from '../components/Ui';
import {api,ApiError,type PracticeRound,type Result,type Room,type PublicQuestion,type ProfileData,type Exam,type ResumeState} from '../services/api';
import {learningPaths} from '../data/content';
function message(e:unknown){return e instanceof Error?e.message:'Request failed';}
function learnerFailure(e:unknown,el:boolean){
 if(!el)return message(e);
 if(message(e)==='Question withdrawn')return 'Η ερώτηση αποσύρθηκε. Μπορείς να ξεκινήσεις νέα εξέταση χωρίς να χαθούν οι καταχωρίσεις σου.';
 if(e instanceof ApiError&&e.status===401)return 'Η συνεδρία δεν αναγνωρίστηκε. Άνοιξε ξανά την εφαρμογή χωρίς νέα εγγραφή.';
 if(e instanceof ApiError&&e.status===429)return 'Προσωρινό όριο χρήσης. Δοκίμασε ξανά σε λίγο.';
 return 'Η ενέργεια δεν ολοκληρώθηκε. Δοκίμασε ξανά.';
}
function canSubmit(question:PublicQuestion|null|undefined,selected:string[]){return !!question&&selected.length>0&&(question.kind!=='sequence'||selected.length===question.options.length)}
function payload(question:PublicQuestion,selected:string[]){return question.kind?selected:selected[0]}
function Answers({question,selected,setSelected,disabled,correct}:{question:PublicQuestion;selected:string[];setSelected:(v:string[])=>void;disabled:boolean;correct?:string[]}){const {state}=useApp(),el=state.locale==='el';const sequence=question.kind==='sequence';return <><div className="answers">{question.options.map((o,i)=>{const index=selected.indexOf(o.id),chosen=index>=0,valid=correct&&(sequence?chosen&&correct[index]===o.id:correct.includes(o.id));return <button key={o.id} disabled={disabled} aria-pressed={chosen} onClick={()=>setSelected(question.kind?(chosen?selected.filter(id=>id!==o.id):[...selected,o.id]):[o.id])} className={`${chosen?'selected':''} ${valid?'correct':correct&&chosen?'incorrect':''}`}><span>{sequence&&chosen?index+1:String.fromCharCode(65+i)}</span><p>{o.text[state.locale]}</p></button>})}</div>{question.kind&&<p role="status">{sequence?(el?'Επίλεξε όλα τα βήματα με τη σωστή σειρά. Πάτησε ξανά ένα βήμα για να το αφαιρέσεις.':'Select every step in the correct order. Select a step again to remove it.'):(el?'Επίλεξε όλες τις σωστές απαντήσεις.':'Select all correct answers.')}{sequence&&` (${selected.length}/${question.options.length})`}</p>}{sequence&&correct&&<div><strong>{el?'Σωστή σειρά':'Correct order'}</strong><ol>{correct.map(id=><li key={id}>{question.options.find(o=>o.id===id)?.text[state.locale]}</li>)}</ol></div>}</>}
function PracticeSession(){const {state,dispatch}=useApp();const el=state.locale==='el';const [round,setRound]=useState<PracticeRound|null>(null),[result,setResult]=useState<Result|null>(null),[selected,setSelected]=useState<string[]>([]),[category,setCategory]=useState(state.practiceCategory),[review,setReview]=useState(state.practiceReview),[spaced,setSpaced]=useState(false),[count,setCount]=useState(0),[busy,setBusy]=useState(false),[error,setError]=useState('');const [done,setDone]=useState(false);const operation=useRef<string|null>(null);const [resumeLoading,setResumeLoading]=useState(true);
useEffect(()=>{let active=true;api<{practice:PracticeRound|null}>('v8/practice/resume').then(r=>{if(active&&r.practice)setRound(r.practice)}).catch(e=>{if(active&&!(e instanceof ApiError&&e.status===409))setError(learnerFailure(e,el))}).finally(()=>{if(active)setResumeLoading(false)});return()=>{active=false}},[state.profile?.id]);
async function next(){if(busy||resumeLoading)return;if(count>=5){setDone(true);return}setBusy(true);setError('');try{const operationId=operation.current??crypto.randomUUID();operation.current=operationId;const r=await api<PracticeRound>('practice/new',{category:category||null,review,spaced,operationId});operation.current=null;setRound(r);setSelected([]);setResult(null);}catch(e){if(review&&e instanceof ApiError&&e.status===404&&count>0){setDone(true)}else if(review&&e instanceof ApiError&&e.status===404){setError(el?'Δεν υπάρχουν ενεργές ερωτήσεις για επανάληψη.':'No enabled questions to review.')}else setError(learnerFailure(e,el))}finally{setBusy(false)}}
async function submit(){if(!round||!canSubmit(round.question,selected)||busy||result)return;setBusy(true);setError('');try{const r=await api<Result>('practice/answer',{id:round.id,option:payload(round.question,selected)});setResult(r);setCount(v=>v+1);dispatch({type:'ADD_ATTEMPT',attempt:r.attempt})}catch(e){setError(learnerFailure(e,el))}finally{setBusy(false)}}
return <main className="practice-page"><div className="page-heading"><div><p className="eyebrow">{el?'ΛΕΙΤΟΥΡΓΙΑ ΕΞΑΣΚΗΣΗΣ':'SERVER PRACTICE'}</p><h1>{el?'Εξάσκηση':'Practice'}</h1></div></div>{error&&<p role="alert" className="field-error">{error}</p>}{round&&!result&&count===0&&(state.practiceCategory||state.practiceReview)&&<p role="status">{el?'Αν υπάρχει ερώτηση που άφησες ανοιχτή, εμφανίζεται πρώτη. Η επιλογή σου ισχύει από την επόμενη ερώτηση.':'An unfinished question appears first. Your selection applies from the next question.'}</p>}{done?<section className="completion-card"><h2>{el?`Ολοκλήρωση ${count} ερωτήσεων`:`${count} questions completed`}</h2><Button onClick={()=>{setCount(0);setRound(null);setResult(null);setDone(false)}}>{el?'Νέα συνεδρία':'New session'}</Button></section>:!round?<section className="question-card"><label htmlFor="practice-mode">{el?'Τύπος εξάσκησης':'Practice type'}</label><select id="practice-mode" value={review?'review':spaced?'spaced':'mixed'} onChange={e=>{setReview(e.target.value==='review');setSpaced(e.target.value==='spaced')}}><option value="mixed">{el?'Προσαρμοσμένη εξάσκηση':'Adaptive practice'}</option><option value="spaced">{el?'Επανάληψη με χρονικά διαστήματα':'Spaced practice'}</option><option value="review">{el?'Επανάληψη λαθών':'Review mistakes'}</option></select><label htmlFor="category">{el?'Κατηγορία':'Category'}</label><select id="category" value={category} onChange={e=>setCategory(e.target.value)}><option value="">{el?'Μικτή επανάληψη':'Mixed review'}</option>{learningPaths.filter(p=>state.counts.some(c=>c.category===p.id)).map(p=><option key={p.id} value={p.id}>{p.title[state.locale]}</option>)}</select><Button disabled={busy||resumeLoading} onClick={next}>{resumeLoading?(el?'Ανάκτηση…':'Recovering…'):(el?'Έναρξη':'Start')}</Button></section>:<section className="question-card"><Progress value={count/5*100} name={el?"Πρόοδος εξάσκησης":"Practice progress"}/><h1>{round.question.prompt[state.locale]}</h1><Answers question={round.question} selected={selected} setSelected={setSelected} disabled={busy||!!result} correct={result?.correctOptionIds??(result?.correctOptionId?[result.correctOptionId]:undefined)}/>{result&&<div role="status" className={`explanation ${result.attempt.correct?'success':'error'}`}><strong>{result.attempt.correct?'✓':'×'} {result.attempt.points} XP</strong><p>{result.explanation[state.locale]}</p><small>{result.source}</small></div>}<div className="question-actions">{result?<Button disabled={busy} onClick={next}>{el?'Συνέχεια':'Continue'}</Button>:<Button disabled={busy||!canSubmit(round.question,selected)} onClick={submit}>{el?'Επιβεβαίωση':'Submit'}</Button>}</div></section>}</main>}
// Preserve the existing monotonic snapshot rule for every already-open room response.
// A null view is intentional: a late response must not reopen an exited room.
function reconcileRoom(old:Room|null,r:Room):Room|null{
 if(!old||old.id!==r.id||r.round<old.round||r.revision<old.revision||old.status==='finished'&&r.status!=='finished')return old;
 if(r.round===old.round&&r.status===old.status){
  const previous=new Map(old.players.map(p=>[p.id,p]));
  if(r.players.length<old.players.length||r.players.some(p=>p.points<(previous.get(p.id)?.points??0)))return old;
  // Preserve a trusted POST acknowledgement that arrived ahead of the event stream.
  return {...r,players:r.players.map(p=>({...p,answered:Math.max(p.answered,previous.get(p.id)?.answered??0)}))};
 }
 return r;
}
export function CloudArena({managed,onLobby}:{managed?:{matchId:string;generation:number;lobbyCode:string;onBack:()=>void};onLobby?:(roomId:string)=>void}={}){const {state,dispatch}=useApp(),el=state.locale==='el';const [room,setRoom]=useState<Room|null>(null),[code,setCode]=useState(''),[selected,setSelected]=useState<string[]>([]),[busy,setBusy]=useState(false),[error,setError]=useState(''),[paused,setPaused]=useState(false);const seen=useRef(0),creation=useRef<string|null>(null),viewEpoch=useRef(0);const roomId=room?.id,roundNumber=room?.round,realtime=room?.realtime===true;const [sync,setSync]=useState<'connecting'|'live'|'fallback'|'recovering'|'offline'>('connecting');const [fallbackConnection,setFallbackConnection]=useState<'ready'|'offline'|'recovering'>('ready');const syncBlocked=room?.status!=='finished'&&(realtime?(sync!=='live'&&sync!=='fallback'):fallbackConnection!=='ready');
const [localNow,setLocalNow]=useState(Date.now),[serverOffset,setServerOffset]=useState(0);
const deadline=room?.deadline,serverNow=room?.serverNow;
useEffect(()=>{setServerOffset(typeof serverNow==='number'?serverNow-Date.now():0)},[roomId,serverNow]);
useEffect(()=>{
 const tick=()=>{if(!document.hidden)setLocalNow(Date.now())};
 tick();if(room?.status!=='active')return;
 const timer=window.setInterval(tick,500);
 document.addEventListener('visibilitychange',tick);
 return()=>{window.clearInterval(timer);document.removeEventListener('visibilitychange',tick)};
},[roomId,roundNumber,room?.status]);
const roundClosed=room?.status==='active'&&typeof deadline==='number'&&localNow+serverOffset>=deadline;
// ArenaWorkspace keeps the authenticated lobby connection and presence lease alive during play.
const remaining=typeof deadline==='number'?Math.max(0,Math.ceil((deadline-localNow-serverOffset)/1000)):0;
function roomFailure(e:unknown){
 const msg=message(e);
 if(e instanceof ApiError&&e.code==='MULTIPLAYER_READ_ONLY')return el?'Το δωμάτιο είναι προσωρινά μόνο για προβολή. Η πρόοδος και τα αποτελέσματά σου διατηρούνται.':'This room is temporarily read-only. Your progress and results are preserved.';
 if(msg==='Answer window closed')return el?'Ο χρόνος του γύρου έληξε. Το δωμάτιο παραμένει ανοιχτό.':'This round has ended. The room remains open.';
 if(msg==='Round still active')return el?'Ο γύρος συνεχίζεται. Δοκίμασε όταν λήξει ο χρόνος.':'The round is still active. Try again when time runs out.';
 if(msg==='Stale round'||msg==='Managed round is stale or closed')return el?'Ο γύρος έχει αλλάξει. Περίμενε να ενημερωθεί η οθόνη.':'The round has changed. Wait for the view to synchronize.';
 if(e instanceof ApiError&&e.status===410)return el?'Το δωμάτιο έχει λήξει. Η πρόοδός σου παραμένει στο προφίλ σου.':'This room has expired. Your progress remains in your profile.';
 if(e instanceof ApiError&&e.status===401)return el?'Η συνεδρία δεν αναγνωρίστηκε. Δοκίμασε να ανοίξεις ξανά την εφαρμογή χωρίς να δημιουργήσεις άλλο προφίλ.':'Your session could not be recognized. Reopen the app without creating another profile.';
 if(e instanceof ApiError&&e.status===403)return el?'Αυτή η ενέργεια δεν επιτρέπεται στην τρέχουσα κατάσταση.':'This action is not available in the current state.';
 if(e instanceof ApiError&&e.status===404)return el?'Το δωμάτιο δεν είναι διαθέσιμο για αυτό το προφίλ.':'This room is not available to this profile.';
 if(e instanceof ApiError&&e.status===429)return el?'Προσωρινό όριο συγχρονισμού. Θα γίνει νέα προσπάθεια.':'Temporary synchronization limit. The app will retry.';
 return el?'Η ενέργεια δεν ολοκληρώθηκε. Έλεγξε τη σύνδεση και δοκίμασε ξανά.':msg;
}
useEffect(()=>{setSelected([])},[roomId,roundNumber]);
useEffect(()=>{
 if(!roomId||paused||room?.status==='finished'||realtime)return;
 let stopped=false,inFlight=false,terminal=false,timer:number|undefined,connectionEpoch=0;
 const governor=roomFallbackGovernor(()=>Date.now(),()=>Math.floor(Math.random()*1000));
 const foreground=()=>!stopped&&!terminal&&!document.hidden&&navigator.onLine;
 const schedule=()=>{
  window.clearTimeout(timer);
  if(!foreground()||inFlight)return;
  timer=window.setTimeout(tick,Math.min(2147483647,governor.delay()));
 };
 async function tick(){
  if(!foreground()||inFlight||!governor.tryStart(navigator.onLine,!document.hidden)){schedule();return}
  inFlight=true;const epoch=connectionEpoch;
  try{
   const r=await api<Room>(`rooms/${roomId}`);
   if(stopped)return;
   if(epoch!==connectionEpoch||!navigator.onLine){governor.finish(false);return}
   setFallbackConnection('ready');
   governor.finish(r.status==='active'&&r.deadline>(r.serverNow??Date.now()));
   terminal=r.status==='finished';
   setRoom(old=>reconcileRoom(old,r));setError('');
  }catch(e){
   if(stopped)return;
   if(epoch!==connectionEpoch||!navigator.onLine){governor.finish(false);return}
   if(e instanceof ApiError&&e.kind==='http'&&e.status>=400&&e.status<500&&![408,429].includes(e.status)){
    terminal=true;governor.finish(false);setError(roomFailure(e));setPaused(true);
   }else{
    // Bounded-cadence recovery only for GET; never replay a participant mutation.
    governor.finish(false,{retryAfterMs:e instanceof ApiError?e.retryAfterMs:undefined});
    setError(e instanceof ApiError&&[429,503].includes(e.status)
     ?(el?'Προσωρινός περιορισμός πόρων. Ο συγχρονισμός θα δοκιμαστεί ξανά.':'Temporary resource pressure. Synchronization will retry.')
     :(el?'Ο συγχρονισμός θα συνεχιστεί όταν είναι διαθέσιμη η σύνδεση.':'Synchronization will resume when the connection is available.'));
   }
  }finally{inFlight=false;schedule()}
 }
 const offline=()=>{connectionEpoch++;setFallbackConnection('offline');schedule()};
 const online=()=>{connectionEpoch++;setFallbackConnection('recovering');schedule()};
 window.addEventListener('online',online);window.addEventListener('offline',offline);
 document.addEventListener('visibilitychange',schedule);
 if(!navigator.onLine)offline();else schedule();
 return()=>{stopped=true;window.clearTimeout(timer);window.removeEventListener('online',online);window.removeEventListener('offline',offline);document.removeEventListener('visibilitychange',schedule)};
},[roomId,paused,room?.status,el,realtime]);
useEffect(()=>{
 if(!roomId||!realtime||paused||room?.status==='finished')return;
 let stopped=false,socket:WebSocket|null=null,timer:number|undefined,handshake:number|undefined,failures=0,generation=0,stream:Room|null=null,freshness:number|undefined,freshUntil=0,hiddenSince=0;
 const id=roomId;
 const cancelTimers=()=>{window.clearTimeout(timer);window.clearTimeout(handshake)};
 const stale=()=>{if(!stopped)setSync(!navigator.onLine?'offline':freshUntil>Date.now()?'fallback':'recovering')};
 const terminal=(msg:string)=>{if(stopped)return;setError(msg);setPaused(true);setSync('offline')};
 const apply=(r:Room)=>{
  if(r.id!==id||!Number.isSafeInteger(r.revision)||r.realtime!==true)throw Error('Invalid room snapshot');
  if(stream&&r.revision<stream.revision)throw Error('Stale room snapshot');
  stream=r;setRoom(old=>reconcileRoom(old,r));
 };
 async function refresh(epoch=generation){
  const r=await api<Room>(`rooms/${id}`);
  if(stopped||epoch!==generation)return null;
  apply(r);return r;
 }
 function retry(delay?:number){
  if(stopped)return;
  stale();cancelTimers();
  if(!navigator.onLine||document.hidden)return;
  // Reconnect only on failure, never use continuous polling while healthy.
  // Exhausting the fast retry burst does not mean the session or room ended.
  // Slow checks stay foreground-only and stop while the tab is offline or hidden.
  const slow=failures>=8;
  const backoff=(slow?120000:Math.min(30000,8000*2**Math.min(failures,2)))+Math.floor(Math.random()*4000);
  failures=Math.min(8,failures+1);
  timer=window.setTimeout(async()=>{
   if(stopped||document.hidden||!navigator.onLine)return;
   const epoch=generation;
   try{
    const r=await refresh(epoch);if(!r||r.status==='finished'||document.hidden||!navigator.onLine)return;
    freshUntil=Date.now()+14000;window.clearTimeout(freshness);freshness=window.setTimeout(stale,14010);connect(true);
   }catch(e){
    if(stopped||epoch!==generation)return;
    if(e instanceof ApiError&&[401,403,404,410].includes(e.status)){terminal(roomFailure(e));return}
    // Honor provider pressure without converting it into a terminal identity error.
    retry(e instanceof ApiError?e.retryAfterMs:undefined)
   }
  },Math.max(backoff,delay??0));
 }
 function connect(recovered=false){
  if(stopped||!navigator.onLine)return;
  cancelTimers();const epoch=++generation;stream=null;
  const url=new URL(`/api/rooms/${id}/events`,location.origin);url.protocol=url.protocol==='https:'?'wss:':'ws:';
  const ws=new WebSocket(url);socket=ws;setSync(recovered?'fallback':'connecting');
  let chain=Promise.resolve();
  handshake=window.setTimeout(()=>ws.close(),10000);
  ws.onmessage=e=>{
   chain=chain.then(async()=>{
    if(stopped||epoch!==generation||socket!==ws)return;
    const frame=JSON.parse(String(e.data));
    if(frame.version!==1||frame.room!==id)throw Error('Invalid event stream');
    if(frame.kind==='snapshot'){
     if(stream||frame.revision!==frame.snapshot?.revision)throw Error('Invalid initial revision');
     apply(frame.snapshot);window.clearTimeout(handshake);window.clearTimeout(freshness);freshUntil=0;failures=0;setSync('live');setError('');return;
    }
    if(frame.kind!=='events'||!stream||!Array.isArray(frame.events)||!frame.events.length)throw Error('Invalid event frame');
    const next=applyDeltas(stream,frame.events);
    if(next){apply(next);return}
    // A round transition or gap requires exactly one authoritative snapshot.
    setSync('recovering');const r=await refresh(epoch);
    if(!r||stopped||epoch!==generation||socket!==ws)return;
    const maxRevision=Math.max(...frame.events.map((event:RoomEvent)=>event.revision));
    if(!Number.isSafeInteger(maxRevision)||r.revision<maxRevision)throw Error('Snapshot behind event stream');
    setSync('live');setError('');
   }).catch(()=>{if(!stopped&&epoch===generation){stale();ws.close()}});
  };
  ws.onerror=()=>{if(!stopped&&epoch===generation)stale()};
  ws.onclose=e=>{
   if(stopped||epoch!==generation)return;
   socket=null;generation++;cancelTimers();
   // A transport close is not evidence that the authenticated room ended.
   retry(e.code===1008?1000:undefined);
  };
 }
 const online=()=>{if(!socket&&!stopped){failures=0;cancelTimers();retry(0)}};
 const offline=()=>{freshUntil=0;stale();cancelTimers();if(socket){socket.close();}else generation++};
 const visible=()=>{if(document.hidden){hiddenSince=Date.now();return}if(stopped)return;const slept=hiddenSince&&Date.now()-hiddenSince>20000;hiddenSince=0;if(slept&&socket){freshUntil=0;stale();socket.close();return}if(!socket)online()};
 setSync('connecting');
 window.addEventListener('online',online);window.addEventListener('offline',offline);document.addEventListener('visibilitychange',visible);
 if(navigator.onLine)connect();else stale();
 return()=>{stopped=true;generation++;cancelTimers();window.clearTimeout(freshness);socket?.close(1000,'Room view closed');window.removeEventListener('online',online);window.removeEventListener('offline',offline);document.removeEventListener('visibilitychange',visible)};
},[roomId,realtime,paused,room?.status==='finished',el]);
useEffect(()=>{if(room?.status==='finished'&&seen.current!==room.round){seen.current=room.round;api<ProfileData>('me').then(data=>dispatch({type:'HYDRATE',data})).catch(e=>setError(roomFailure(e)))}},[room?.status,room?.round,dispatch]);
async function action(path:string,b:object={}){if(busy)return;const epoch=++viewEpoch.current;setBusy(true);setError('');try{const creating=path==='rooms/create';const r=await api<Room>(path,creating?{operationId:creation.current??=crypto.randomUUID()}:b);if(epoch!==viewEpoch.current)return;if(creating)creation.current=null;if(roomId&&!creating)setRoom(old=>reconcileRoom(old,r));else setRoom(r);setPaused(false)}catch(e){if(epoch===viewEpoch.current)setError(path==='rooms/join'&&e instanceof ApiError&&e.status===404?(el?'Δεν είναι δυνατή η είσοδος. Έλεγξε τον κωδικό και αν υπάρχει διαθέσιμη θέση στο δωμάτιο.':'Unable to join. Check the code and whether the room has an available place.'):roomFailure(e))}finally{setBusy(false)}}
useEffect(()=>{
 const profile=state.profile?.id;if(!profile)return;
 let active=true;const epoch=viewEpoch.current;
 async function restore(){
  if(managed)return api<Room>('rooms/'+managed.matchId);
  const viewed=lastRoomViewed(profile!);
  if(viewed){
   try{const current=await api<Room>('rooms/'+viewed);return current.status==='finished'?null:current}
   catch(e){if(e instanceof ApiError&&[403,404,410].includes(e.status)){rememberRoomViewed(profile!,null);return null}throw e}
  }
  const r=await api<ResumeState>('resume');
  return r.roomId?api<Room>('rooms/'+r.roomId):null;
 }
 restore().then(r=>{if(active&&r&&epoch===viewEpoch.current){setRoom(old=>old??r);setPaused(false)}})
 .catch(e=>{if(active&&epoch===viewEpoch.current)setError(roomFailure(e))});
 return()=>{active=false};
},[state.profile?.id,managed?.matchId]);
useEffect(()=>{if(!managed&&state.profile?.id&&room)rememberRoomViewed(state.profile.id,room.status==='finished'?null:room.id)},[state.profile?.id,room?.id,room?.status]);
async function resumeRoom(){if(busy)return;const epoch=++viewEpoch.current;setBusy(true);setError('');try{const resume=await api<ResumeState>('resume');if(!resume.roomId)throw new Error(el?'Δεν υπάρχει ενεργό δωμάτιο':'No active room');const r=await api<Room>(`rooms/${resume.roomId}`);if(epoch===viewEpoch.current){setRoom(r);setPaused(false)}}catch(e){if(epoch===viewEpoch.current)setError(roomFailure(e))}finally{setBusy(false)}}
async function answer(){
 if(!room?.question||room.status!=='active'||Date.now()+serverOffset>=room.deadline||busy||syncBlocked||!state.profile||!canSubmit(room.question,selected))return;
 const id=room.id,round=room.round,playerId=state.profile.id,epoch=viewEpoch.current;
 setBusy(true);setError('');
 try{
  const ack=await api<{accepted:boolean}>(`rooms/${id}/answer`,{round,option:payload(room.question,selected),...(managed?{generation:managed.generation}:{})});
  if(ack?.accepted!==true)throw new Error(el?'Η υποβολή δεν επιβεβαιώθηκε.':'Submission not confirmed.');
  // The trusted API confirms only this participant's submission. No client scoring
  // or other-player state updates. Ignore an ACK for an exited/advanced room.
  setRoom(old=>old&&old.id===id&&old.round===round&&old.status==='active'
   ?{...old,players:old.players.map(p=>p.id===playerId?{...p,answered:1}:p)}
   :old);
 }catch(e){if(epoch===viewEpoch.current)setError(roomFailure(e))}finally{setBusy(false)}
}
const me=room?.players.find(p=>p.id===state.profile?.id);
// An internal match ID is never a participant-facing invitation code.
const shareableCode=managed?.lobbyCode??room?.id??"";
return <main><div className="page-heading"><div><p className="eyebrow">{el?'ΠΟΛΛΟΙ ΠΑΙΚΤΕΣ':'MULTIPLAYER'}</p><h1>Station Arena</h1><p>{el?'Ιδιωτικά δωμάτια έως 25 συμμετέχοντες':'Private rooms for up to 25 participants'}</p></div></div>{error&&<p className="field-error" role="alert">{error}</p>}{room&&!realtime&&room.status!=='finished'&&fallbackConnection!=='ready'&&<p data-testid="fallback-connection" role="status" aria-live="polite">{fallbackConnection==='offline'?(el?'Εκτός σύνδεσης — η πρόοδος διατηρείται.':'Offline — progress is preserved.'):(el?'Ανάκτηση συγχρονισμού…':'Recovering synchronization…')}</p>}{room&&realtime&&room.status!=='finished'&&<p role="status" aria-live="polite">{sync==='live'?(el?'Ζωντανός συγχρονισμός':'Live synchronization'):sync==='fallback'?(el?'Εφεδρικός συγχρονισμός':'Fallback synchronization'):(el?'Ανάκτηση συγχρονισμού — η κατάσταση ενδέχεται να μην είναι ενημερωμένη.':'Recovering synchronization — displayed state may be stale.')}</p>}{!room&&managed?<section className="lobby-card"><Button onClick={managed.onBack}>{el?'Επιστροφή στο δωμάτιο':'Back to lobby'}</Button></section>:!room?<section className="lobby-card"><Button disabled={busy} onClick={()=>action('rooms/create')}>{el?'Νέο δωμάτιο':'Create room'}</Button><Button variant="secondary" disabled={busy} onClick={resumeRoom}>{el?'Συνέχιση ενεργού δωματίου':'Resume active room'}</Button><label htmlFor="room-code">{el?'Κωδικός δωματίου':'Room code'}</label><input id="room-code" value={code} maxLength={24} onChange={e=>setCode(e.target.value.trim().toLowerCase())}/><Button disabled={busy||code.length!==24} onClick={()=>action('rooms/join',{id:code})}>{el?'Συμμετοχή / επανασύνδεση':'Join / reconnect'}</Button></section>:<div className="arena-layout"><section>{room.status==='active'&&room.question?<section className="question-card"><p className="eyebrow">{el?'ΓΥΡΟΣ':'ROUND'} {room.round}/5</p><h1>{room.question.prompt[state.locale]}</h1>{roundClosed?<p role="status">{el?'Ο χρόνος του γύρου έληξε. Το δωμάτιο παραμένει ανοιχτό.':'This round has ended. The room remains open.'}</p>:<p role="timer" aria-label={el?'Χρόνος που απομένει':'Time remaining'}>{el?`Χρόνος: ${remaining} δευτ.`:`Time: ${remaining}s`}</p>}<Answers question={room.question} selected={selected} setSelected={setSelected} disabled={busy||syncBlocked||roundClosed||!!me?.answered}/><Button disabled={busy||syncBlocked||roundClosed||!canSubmit(room.question,selected)||!!me?.answered} onClick={answer}>{me?.answered?(el?'Καταχωρήθηκε':'Submitted'):(el?'Υποβολή':'Submit')}</Button></section>:<EmptyState title={room.status==='finished'?(el?'Ο αγώνας ολοκληρώθηκε':'Match finished'):(el?'Αναμονή συμμετεχόντων':'Waiting for players')} body={`${room.players.length}/25`}/>}</section><aside className="lobby-card"><span className="room-code" style={{overflowWrap:'anywhere'}}>{shareableCode}</span><Button variant="secondary" onClick={()=>navigator.clipboard.writeText(shareableCode).catch(()=>setError(el?'Δεν ήταν δυνατή η αντιγραφή του κωδικού.':'Could not copy the room code.'))}>{el?'Αντιγραφή κωδικού':'Copy code'}</Button><div className="player-list">{room.players.map(p=><div key={p.id}><span className="avatar">{p.name.slice(0,1)}</span><p><strong>{p.name}</strong><small>{p.points} XP {p.answered?'✓':''}</small></p></div>)}</div>{!managed&&room.status!=='finished'&&(room.host||roundClosed)&&<Button disabled={busy||syncBlocked||(room.status==='active'&&!roundClosed&&!room.players.every(p=>p.answered))} onClick={()=>action(`rooms/${room.id}/advance`,{round:room.round})}>{room.status==='lobby'?(el?'Έναρξη':'Start'):(el?'Επόμενος γύρος':'Next round')}</Button>}{paused&&<Button onClick={()=>setPaused(false)}>{el?'Συνέχιση συγχρονισμού':'Resume sync'}</Button>}{!managed&&onLobby&&<Button variant="secondary" disabled={busy} onClick={()=>onLobby(room.id)}>{el?'Μόνιμο δωμάτιο':'Persistent lobby'}</Button>}{!managed&&onLobby&&room.host&&room.status==='lobby'&&<Button disabled={busy} onClick={()=>onLobby(room.id)}>{el?'Προσκάλεσε συμμετέχοντες':'Invite participants'}</Button>}{!managed&&<Button variant="secondary" disabled={busy} onClick={()=>action('rooms/create')}>{el?'Νέο δωμάτιο':'Create room'}</Button>}<Button variant="ghost" onClick={()=>{if(managed){managed.onBack();return}viewEpoch.current++;if(state.profile?.id)rememberRoomViewed(state.profile.id,null);setRoom(null);setCode('');setError('');setPaused(false);seen.current=0}}>{el?'Επιστροφή':'Back'}</Button></aside></div>}</main>}

function ExamSession(){const {state,dispatch}=useApp(),el=state.locale==='el';const [exam,setExam]=useState<Exam|null>(null),[selected,setSelected]=useState<string[]>([]),[busy,setBusy]=useState(false),[error,setError]=useState('');const [withdrawn,setWithdrawn]=useState(false);
useEffect(()=>{let active=true;api<ResumeState>('resume').then(r=>r.examId?api<Exam>('exams/'+r.examId):null).then(e=>{if(active&&e)setExam(e)}).catch(e=>{if(active)setError(learnerFailure(e,el))});return()=>{active=false}},[state.profile?.id]);
async function start(){if(busy)return;setBusy(true);setError('');setWithdrawn(false);try{const resume=await api<ResumeState>('resume');setExam(resume.examId?await api<Exam>(`exams/${resume.examId}`):await api<Exam>('exams/start',{}));setSelected([])}catch(e){setWithdrawn(message(e)==='Question withdrawn');setError(learnerFailure(e,el))}finally{setBusy(false)}}
async function submit(){if(!exam?.question||!canSubmit(exam.question,selected)||busy)return;setBusy(true);setError('');try{const next=await api<Exam>(`exams/${exam.id}/answer`,{position:exam.position,option:payload(exam.question,selected)});setExam(next);setSelected([]);if(next.status==='finished')dispatch({type:'HYDRATE',data:await api<ProfileData>('me')})}catch(e){setWithdrawn(message(e)==='Question withdrawn');setError(learnerFailure(e,el))}finally{setBusy(false)}}
return <main className="practice-page"><div className="page-heading"><div><p className="eyebrow">{el?'ΛΕΙΤΟΥΡΓΙΑ ΕΞΕΤΑΣΗΣ':'EXAM MODE'}</p><h1>{el?'Εξέταση':'Exam'}</h1></div></div>{error&&<p role="alert" className="field-error">{error}</p>}{withdrawn&&exam&&<Button disabled={busy} onClick={start}>{el?'Νέα εξέταση':'Start a new exam'}</Button>}{!exam?<section className="question-card"><p>{el?'Πέντε ερωτήσεις. Τα αποτελέσματα εμφανίζονται μετά την ολοκλήρωση.':'Five questions. Results appear only after completion.'}</p><Button disabled={busy} onClick={start}>{el?'Έναρξη / συνέχιση εξέτασης':'Start / resume exam'}</Button></section>:exam.status==='finished'?<section className="completion-card"><h2>{el?'Αποτέλεσμα εξέτασης':'Exam result'}</h2><h1>{exam.correct}/{exam.total}</h1><p>{exam.points} XP</p><Button onClick={()=>setExam(null)}>{el?'Νέα εξέταση':'New exam'}</Button></section>:exam.question&&<section className="question-card"><Progress value={exam.answered/exam.total*100} name={el?"Πρόοδος εξέτασης":"Exam progress"}/><p className="eyebrow">{exam.position}/{exam.total}</p><h1>{exam.question.prompt[state.locale]}</h1><Answers question={exam.question} selected={selected} setSelected={setSelected} disabled={busy}/><Button disabled={busy||!canSubmit(exam.question,selected)} onClick={submit}>{el?'Υποβολή':'Submit'}</Button></section>}</main>}
export function CloudPractice(){const {state}=useApp();const [mode,setMode]=useState<'practice'|'exam'>('practice');const [ready,setReady]=useState(false);useEffect(()=>{let active=true;api<ResumeState>('resume').then(r=>{if(active&&r.examId)setMode('exam')}).catch(()=>{}).finally(()=>{if(active)setReady(true)});return()=>{active=false}},[state.profile?.id]);if(!ready)return <p role="status">{state.locale==='el'?'Ανάκτηση δραστηριότητας…':'Recovering activity…'}</p>;return <><div className="segmented" style={{marginBottom:16}}><button className={mode==='practice'?'active':''} onClick={()=>setMode('practice')}>{state.locale==='el'?'Εξάσκηση':'Practice'}</button><button className={mode==='exam'?'active':''} onClick={()=>setMode('exam')}>{state.locale==='el'?'Εξέταση':'Exam'}</button></div>{mode==='practice'?<PracticeSession/>:<ExamSession/>}</>}
