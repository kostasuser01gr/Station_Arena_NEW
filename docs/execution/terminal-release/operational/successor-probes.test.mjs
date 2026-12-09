import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,readFileSync,readdirSync,rmSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {tmpdir} from 'node:os';
import {pathToFileURL} from 'node:url';
import {bindSuccessorProbes} from './successor-probes.mjs';
import {release,regressionNames} from './lifecycle.mjs';
import {migrationStatements} from '../../../../integration/v7-migrations.mjs';
const a=x=>x.repeat(32);
const uid=x=>[8,4,4,4,12].map(n=>x.repeat(n)).join('-');
const tx={mode:'FIXTURE',id:'SA-V2-LIVE-FIXTURE-ABC123',phase:'BROWSER_VERIFIED',attempts:1,release,workerId:a('a'),d1Id:uid('b'),doId:a('c'),managedVersion:uid('d'),
 production:{accountId:a('1'),workerId:a('2'),d1Id:uid('2'),doId:a('2')},intent:{
 workerName:'station-arena-isolated-567abc',origin:'https://station-arena-isolated-567abc.kostasfoskolakis19.workers.dev'},
 exposureEndsAt:Date.now()+240000,cleanupDeadline:Date.now()+250000};
const noOp=()=>{throw Error('must not reach port')};
test('real probe adapter rejects production DB, fake staging URL and wrong operational phase before any call',async()=>{
 const p=bindSuccessorProbes({fetcher:noOp,observe:noOp,queryD1:noOp});
 for(const change of [{d1Id:tx.production.d1Id},{intent:{...tx.intent,origin:'https://station-arena-new.kostasfoskolakis19.workers.dev'}},{phase:'AUTHORIZED'}]){
  await assert.rejects(p.runSuccessorScenarios({...tx,...change}),/invalid isolated|regression phase/);
 }
});

test('same successor port drives all eight assertions through the pinned V2 bundled runtime',
 {skip:!process.env.SA_MINIFLARE_MODULE||!process.env.SA_V2_VERIFIED_PACKAGE_DIR},async()=>{
 const {Miniflare,convertV4MiniflareOptions}=await import(pathToFileURL(process.env.SA_MINIFLARE_MODULE).href);
 const scratch=mkdtempSync(join(tmpdir(),'arena-v2-connected-probes-'));
 const frozen=process.env.SA_V2_VERIFIED_PACKAGE_DIR, role='managed';
 const options=role=>convertV4MiniflareOptions({
  modules:[{type:'ESModule',path:join(scratch,'index.js'),contents:readFileSync(resolve(frozen,role,'bundle/index.js'),'utf8')}],
  modulesRoot:scratch,compatibilityDate:'2026-07-30',bindings:{SA_ARENA_MODEL:'1'},d1Databases:{DB:tx.d1Id},
  d1Persist:join(scratch,'d1'),durableObjectsPersist:join(scratch,'do'),
  durableObjects:{ROOM_EVENTS:{className:'StationArenaRoomEvents',useSQLite:true}}
 });
 const mf=new Miniflare(options('managed'));let versionId=tx.managedVersion;
 try{
  const db=await mf.getD1Database('DB');
  const files=[...readdirSync(resolve(frozen,role,'migrations')).sort().map(p=>'migrations/'+p),
    'deployment/arena-match-model.candidate.sql','deployment/arena-managed-write-fence.candidate.sql'];
  for(const name of files){
   const statements=migrationStatements(readFileSync(resolve(frozen,role,name),'utf8'));
   await db.batch(statements.map(s=>db.prepare(s)));
  }
  for(let i=0;i<8;i++){
   await db.prepare('INSERT INTO questions VALUES(?,?,?,?,?,?,?,?,?)').bind(
    'sa-v2-synth-'+i,'synthetic',1,JSON.stringify({en:'Synthetic',el:'Synthetic'}),
    JSON.stringify([{id:'a',text:{en:'A',el:'A'}},{id:'b',text:{en:'B',el:'B'}}]),'a',
    JSON.stringify({en:'Synthetic',el:'Synthetic'}),'SYNTHETIC-FIXTURE',1).run();
  }
  const port=bindSuccessorProbes({
   observe:async()=>({transaction:tx.id,workerId:tx.workerId,accountId:tx.production.accountId,d1Id:tx.d1Id,doId:tx.doId,
    versionId,syntheticOnly:true,independentOwnerAndBindings:true,noOtherIngress:true,previewsEnabled:false,hostnameEnabled:true}),
   queryD1:async(t,sql,p)=>{assert.equal(t.d1Id,tx.d1Id);return db.prepare(sql).bind(...p).all();},
   fetcher:async(url,init)=>{
    assert.equal(new URL(url).origin,tx.intent.origin);
    const r=await mf.dispatchFetch(url,init);
    return {status:r.status,url,redirected:false,headers:r.headers,text:()=>r.text()};
   }
  });
  const result=await port.runSuccessorScenarios(tx);
  assert.equal(result.syntheticOnly,true);
  assert.deepEqual(Object.keys(result.scenarios).sort(),[...regressionNames].sort());
  assert.ok(Object.values(result.scenarios).every(x=>x.pass===true&&/^[a-f0-9]{64}$/.test(x.evidenceHash)));
  const independentlySettled=await port.verifySuccessorSettlement(tx,result);assert.deepEqual(independentlySettled,result);
  await assert.rejects(port.verifySuccessorSettlement(tx,{...result,syntheticOnly:false}),/changed/);
  await assert.rejects(port.runSuccessorScenarios(tx),/already used/);
  const writeFence=await db.prepare("UPDATE arena_write_fence SET frozen=1,epoch=epoch+1 WHERE singleton=1 AND frozen=0 AND epoch=0 RETURNING epoch").first();
  assert.equal(writeFence.epoch,1);
  await mf.setOptions(options('rollback'));versionId=uid('e');
  const rollback=await port.fencedRuntimeProbe(tx,versionId,'rollback');
  assert.equal(rollback.readOnlyVerified,true);
  await mf.setOptions(options('managed'));versionId=uid('f');
  const forward=await port.fencedRuntimeProbe(tx,versionId,'managed');
  assert.equal(forward.exactMatch,true);assert.equal(forward.exactProfile,true);
 
 }finally{await mf.dispose();rmSync(scratch,{recursive:true,force:true});}
});

test('provider probe must account before any real D1 or HTTP call',async()=>{
 let observations=0,queries=0;const p=bindSuccessorProbes({fetcher:assert.fail,observe:async t=>{observations++;return {transaction:t.id,workerId:t.workerId,accountId:t.production.accountId,d1Id:t.d1Id,doId:t.doId,versionId:t.managedVersion,syntheticOnly:true,independentOwnerAndBindings:true,noOtherIngress:true,previewsEnabled:false}},queryD1:async()=>{queries++;return {success:true,results:[]}}});
 await assert.rejects(p.runSuccessorScenarios({...tx,mode:'PROVIDER'}),/accounting required/);assert.equal(observations,0);
 const units=[];await assert.rejects(p.runSuccessorScenarios({...tx,mode:'PROVIDER'},{account:k=>{units.push(k);if(k==='d1Operations')throw Error('budget exhausted')}}),/budget exhausted/);
 assert.deepEqual(units,['cloudflareApi','d1Operations']);assert.equal(queries,0);
});
