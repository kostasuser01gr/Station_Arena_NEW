// Test-only entrypoint. This module is never in the frozen deployment package.
import gateway,{StationArenaRoomEvents as Base} from '../integration/arena-model-fixture.mjs';
export default gateway;
export class StationArenaRoomEvents extends Base {
 #assertLocal(code){
  if(this.env.SA_HYBRID_LOCAL_ONLY!=='1'||typeof code!=='string'||!(/^[a-f0-9]{24}$/).test(code))throw Error('Local synthetic fixture only');
 }
 #matching(code,player){
  return this.ctx.getWebSockets().filter(ws=>{const a=ws.deserializeAttachment();return a?.managedLobby===code&&(player===undefined||a.player===player)});
 }
 syntheticHybridSocketState(code,player){
  this.#assertLocal(code);
  const sockets=this.#matching(code,player);
  const counts=new Map();
  for(const ws of sockets){if(ws.readyState!==1)continue;const id=ws.deserializeAttachment().player;counts.set(id,(counts.get(id)??0)+1)}
  return {open:[...counts.values()].reduce((a,b)=>a+b,0),distinctPlayers:counts.size,maximumPerPlayer:Math.max(0,...counts.values()),tracked:sockets.length};
 }
 syntheticHybridClosePeer(code,player){
  this.#assertLocal(code);
  if(typeof player!=='string'||!player.length)throw Error('Missing synthetic player');
  const matches=this.#matching(code,player).filter(ws=>ws.readyState===1);
  if(matches.length!==1)throw Error('Exactly one open server socket required');
  const ws=matches[0];
  ws.close(1012,'Synthetic recovery test');
  const stateAfterClose=ws.readyState;
  if(stateAfterClose!==2&&stateAfterClose!==3)throw Error('Server did not initiate closure');
  return {selected:matches.length,closeInitiated:true,stateAfterClose};
 }
}
