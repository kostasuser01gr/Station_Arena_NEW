import type {Room} from '../services/api';
export type RoomEvent={revision:number;operation:string;kind:'membership'|'round'|'answered';playerId:string|null;playerName:string|null;round:number;status:Room['status']};
export function applyDeltas(view:Room,events:RoomEvent[]):Room|null{
 let revision=view.revision, players=view.players;
 // A single map and copy per frame, rather than one array/map per answered event.
 let changed:Map<string,Room['players'][number]>|null=null;
 let membershipChanged=false;
 for(const e of events){
  if(!Number.isSafeInteger(e.revision)||typeof e.operation!=='string')return null;
  if(e.revision<=revision)continue;
  if(e.revision!==revision+1||e.round!==view.round||e.status!==view.status)return null;
  if(!changed)changed=new Map(players.map(p=>[p.id,p]));
  if(e.kind==='answered'&&view.status==='active'&&e.playerId!==null&&changed.has(e.playerId)){
   const p=changed.get(e.playerId)!;if(!p.answered)changed.set(p.id,{...p,answered:1});
  }else if(e.kind==='membership'&&(view.status==='lobby'||view.status==='active')&&typeof e.playerId==='string'&&typeof e.playerName==='string'&&!changed.has(e.playerId)){
   changed.set(e.playerId,{id:e.playerId,name:e.playerName,points:0,answered:0});membershipChanged=true;
  }else return null;
  revision=e.revision;
 }
 if(!changed)return view;
 players=Array.from(changed.values());
 if(membershipChanged)players.sort((a,b)=>b.points-a.points||a.id.localeCompare(b.id));
 return {...view,revision,players};
}
