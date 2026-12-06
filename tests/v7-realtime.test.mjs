import test from 'node:test';
import assert from 'node:assert/strict';
import {applyDeltas} from '../src/engines/realtime.ts';
const players=Array.from({length:25},(_,i)=>({id:String(i),name:'Fixture',points:0,answered:0}));
const view={id:'fixture',revision:0,round:1,status:'active',players,deadline:0,host:false,question:null};
const events=players.map((p,i)=>({revision:i+1,operation:'a'+i,kind:'answered',playerId:p.id,playerName:null,round:1,status:'active'}));
function prior(view,events){
  let current=view;
 for(const e of events){
  if(!Number.isSafeInteger(e.revision)||typeof e.operation!=='string')return null;
  if(e.revision<=current.revision)continue;
  if(e.revision!==current.revision+1||e.round!==current.round||e.status!==current.status)return null;
  if(e.kind==='answered'&&current.status==='active'&&current.players.some(p=>p.id===e.playerId)){
   current={...current,revision:e.revision,players:current.players.map(p=>p.id===e.playerId?{...p,answered:1}:p)};
  }else if(e.kind==='membership'&&current.status==='lobby'&&typeof e.playerId==='string'&&typeof e.playerName==='string'&&!current.players.some(p=>p.id===e.playerId)){
   const players=[...current.players,{id:e.playerId,name:e.playerName,points:0,answered:0}].sort((a,b)=>b.points-a.points||a.id.localeCompare(b.id));
   current={...current,revision:e.revision,players};
  }else return null; // Round changes and unrecognized/gapped deltas require the authoritative snapshot.
 }
 return current;

}
test('batch delta parity including stale, duplicate, gap and invalid event',()=>{
 for(const es of [events,events.slice(0,1),[events[0],events[0],...events.slice(1)],events.slice(1),[...events,{...events[0],revision:26,round:2}],[{...events[0],playerId:'absent'}]]){
  assert.deepEqual(applyDeltas(view,es),prior(view,es));
 }
 const lobby={...view,status:'lobby',round:0,players:[]};
 const joins=players.map((p,i)=>({...events[i],kind:'membership',status:'lobby',round:0,playerName:p.name}));
 assert.deepEqual(applyDeltas(lobby,joins),prior(lobby,joins));
 assert.equal(view.players.every(p=>!p.answered),true);
});
test('matched client batch microbenchmark; diagnostic only',()=>{
 const loops=20000,run=fn=>{const t=performance.now();for(let i=0;i<loops;i++)fn(view,events);return performance.now()-t};
 run(prior);run(applyDeltas);
 const samples=[0,1,2].map(i=>i%2?[run(prior),run(applyDeltas)]:[run(prior),run(applyDeltas)]);
 console.log(JSON.stringify({scenario:'client-delta-batch-25',loops,baselineMs:samples.map(x=>x[0]),candidateMs:samples.map(x=>x[1]),qualification:'CPU microbenchmark only; not WSS end-to-end'}));
});
