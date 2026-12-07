import {useEffect,useState} from 'react';
import {useApp} from '../app/AppContext';
import {Button} from '../components/Ui';
import {api} from '../services/api';
import {CloudArena} from './CloudPlay';
import MatchLobby from './MatchLobby';
const codeShape=/^[a-f0-9]{24}$/;
const key=(profile:string)=>'station-arena-open:managed-lobby:'+profile;
function stored(profile:string){try{return sessionStorage.getItem(key(profile))??''}catch{return ''}}
function store(profile:string,code:string){try{if(code)sessionStorage.setItem(key(profile),code);else sessionStorage.removeItem(key(profile))}catch{}}
export function ArenaWorkspace(){
 const {state}=useApp(),el=state.locale==='el',profile=state.profile?.id??'';
 const [enabled,setEnabled]=useState(false),[entry,setEntry]=useState(''),[code,setCode]=useState(''),[match,setMatch]=useState<{matchId:string;generation:number}|null>(null),[busy,setBusy]=useState(false);
 useEffect(()=>{
  let active=true;setEnabled(false);setCode('');setMatch(null);
  if(profile)void api<{enabled:boolean}>('v8/arena-lobbies-capability').then(r=>{if(active&&r.enabled===true){setEnabled(true);const previous=stored(profile);if(codeShape.test(previous))setCode(previous)}}).catch(()=>{});
  return()=>{active=false};
 },[profile]);
 async function open(chosen:string){
  if(busy||!codeShape.test(chosen))return;setBusy(true);
  try{await api('v8/arena-lobbies/'+chosen+'/adopt',{})}catch{/* Join will be offered for already adopted lobbies; no legacy history is exposed. */}
  finally{store(profile,chosen);setCode(chosen);setMatch(null);setBusy(false)}
 }
 if(enabled&&code&&match)return <CloudArena key={match.matchId+':'+match.generation} managed={{...match,lobbyCode:code,onBack:()=>setMatch(null)}}/>;
 if(enabled&&code)return <MatchLobby code={code} onBack={()=>{store(profile,'');setCode('');setMatch(null)}} onPlay={(matchId,generation)=>setMatch({matchId,generation})}/>;
 return <>{enabled&&<section aria-label={el?'Μόνιμο δωμάτιο':'Persistent lobby'}>
  <label htmlFor="persistent-room-code">{el?'Κωδικός μόνιμου δωματίου':'Persistent room code'}</label>
  <input id="persistent-room-code" maxLength={24} value={entry} onChange={e=>setEntry(e.currentTarget.value.trim().toLowerCase())}/>
  <Button disabled={busy||!codeShape.test(entry)} onClick={()=>void open(entry)}>{el?'Άνοιγμα δωματίου':'Open lobby'}</Button>
 </section>}<CloudArena onLobby={enabled?roomId=>void open(roomId):undefined}/></>;
}
