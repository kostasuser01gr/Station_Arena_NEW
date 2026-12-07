import {useEffect,useRef,useState} from 'react';
import {useApp} from '../app/AppContext';
import {Button} from '../components/Ui';
import {api} from '../services/api';
import {CloudArena} from './CloudPlay';
import MatchLobby from './MatchLobby';
const codeShape=/^[a-f0-9]{24}$/;
const key=(profile:string)=>'station-arena-open:managed-lobby:'+profile;
function stored(profile:string){try{return sessionStorage.getItem(key(profile))??''}catch{return ''}}
function store(profile:string,code:string){try{if(code)sessionStorage.setItem(key(profile),code);else sessionStorage.removeItem(key(profile))}catch{}}
type RecoveryPage={lobbies:{code:string}[];nextCursor:string|null};

export function ArenaWorkspace(){
 const {state}=useApp(),el=state.locale==='el',profile=state.profile?.id??'',requested=state.practiceCategory;
 const [enabled,setEnabled]=useState<boolean|null>(null),[entry,setEntry]=useState(''),[code,setCode]=useState(''),[match,setMatch]=useState<{matchId:string;generation:number;results?:boolean}|null>(null),[busy,setBusy]=useState(false);
 const [recovering,setRecovering]=useState(false),[recoverFailed,setRecoverFailed]=useState(false),[rooms,setRooms]=useState<string[]|null>(null),[cursor,setCursor]=useState<string|null>(null);
 const scope=useRef(0),recoveryBusy=useRef(false);
 useEffect(()=>{
  let active=true;scope.current++;recoveryBusy.current=false;setEnabled(null);setCode('');setMatch(null);setBusy(false);setRooms(null);setCursor(null);setRecovering(false);setRecoverFailed(false);
  if(profile)void api<{enabled:boolean}>('v8/arena-lobbies-capability').then(r=>{
   if(!active)return;
   setEnabled(r.enabled===true);
   if(r.enabled!==true)return;
   const target=requested.startsWith('managed:')?requested.slice(8):requested?'':stored(profile);
   if(codeShape.test(target)){store(profile,target);setCode(target)}
  }).catch(()=>{if(active)setEnabled(false)});
  return()=>{active=false;scope.current++};
 },[profile,requested]);
 function select(chosen:string){if(!codeShape.test(chosen))return;store(profile,chosen);setCode(chosen);setMatch(null)}
 async function open(chosen:string){
  if(busy||!codeShape.test(chosen))return;const epoch=scope.current;setBusy(true);
  try{await api('v8/arena-lobbies/'+chosen+'/adopt',{})}catch{/* Join is available for adopted lobbies; adoption remains server-authorized. */}
  finally{if(epoch===scope.current){select(chosen);setBusy(false)}}
 }
 async function recover(after?:string){
  if(recoveryBusy.current)return;
  const epoch=scope.current;recoveryBusy.current=true;setRecovering(true);setRecoverFailed(false);
  try{
   const page=await api<RecoveryPage>('v8/arena-recovery'+(after?'?cursor='+encodeURIComponent(after):''));
   if(!Array.isArray(page.lobbies))throw new Error('Invalid lobby list');
   const next=page.lobbies.map(x=>x.code).filter(x=>codeShape.test(x));
   if(epoch===scope.current){setRooms(old=>after?[...new Set([...(old??[]),...next])]:next);setCursor(page.nextCursor)}
  }catch{if(epoch===scope.current)setRecoverFailed(true)}
  finally{if(epoch===scope.current){recoveryBusy.current=false;setRecovering(false)}}
 }
 if(enabled&&code)return <>
  <div hidden={match!==null}><MatchLobby key={profile+':'+code} code={code} onBack={()=>{store(profile,'');setCode('');setMatch(null)}}
   onPlay={(matchId,generation,results)=>setMatch({matchId,generation,results})}
   onRoomState={view=>setMatch(current=>current&&!current.results&&(view.matchId!==current.matchId||view.phase!=='open'||view.generation!==current.generation)?null:current)}/></div>
  {match&&<CloudArena key={match.matchId+':'+match.generation} managed={{matchId:match.matchId,generation:match.generation,lobbyCode:code,onBack:()=>setMatch(null)}}/>}
 </>;
 if(requested.startsWith('managed:')&&enabled!==true)return enabled===null?
  <p role="status">{el?'Ανάκτηση δωματίου…':'Restoring lobby…'}</p>:
  <p role="alert">{el?'Δεν είναι διαθέσιμη η ανάκτηση αυτού του δωματίου. Δεν ανοίχτηκε άλλο δωμάτιο.':'This lobby could not be restored. No other lobby was opened.'}</p>;
 return <>{enabled&&<section aria-label={el?'Μόνιμο δωμάτιο':'Persistent lobby'}>
  <label htmlFor="persistent-room-code">{el?'Κωδικός μόνιμου δωματίου':'Persistent room code'}</label>
  <input id="persistent-room-code" maxLength={24} value={entry} onChange={e=>setEntry(e.currentTarget.value.trim().toLowerCase())}/>
  <Button disabled={busy||!codeShape.test(entry)} onClick={()=>void open(entry)}>{el?'Άνοιγμα δωματίου':'Open lobby'}</Button>
  <Button variant="secondary" disabled={recovering} onClick={()=>void recover()}>{el?'Τα ενεργά δωμάτιά μου':'My active lobbies'}</Button>
  {recovering&&<p role="status">{el?'Αναζήτηση δωματίων…':'Finding lobbies…'}</p>}
  {recoverFailed&&<p role="alert">{el?'Δεν βρέθηκε σύνδεση με τα δωμάτιά σου. Δοκίμασε ξανά.':'Could not load your lobbies. Try again.'}</p>}
  {rooms?.length===0&&!recovering&&<p role="status">{el?'Δεν έχεις ενεργά μόνιμα δωμάτια.':'You have no open persistent lobbies.'}</p>}
  {!!rooms?.length&&<ul>{rooms.map(id=><li key={id}><Button onClick={()=>select(id)}>{el?'Επιστροφή στο δωμάτιο':'Return to lobby'} <code>{id}</code></Button></li>)}</ul>}
  {cursor&&<Button variant="secondary" disabled={recovering} onClick={()=>void recover(cursor)}>{el?'Περισσότερα δωμάτια':'More lobbies'}</Button>}
 </section>}<CloudArena key={profile+':'+requested} onLobby={enabled?roomId=>void open(roomId):undefined}/></>;
}
