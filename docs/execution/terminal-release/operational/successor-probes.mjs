import {randomUUID,randomBytes,createHash} from 'node:crypto';
import {regressionNames,release} from './lifecycle.mjs';

const check=(x,m)=>{if(!x)throw Error(m)};
const digest=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
const roomId=/^[0-9a-f]{24}$/;
const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const cookie=/^__Host-[A-Za-z0-9_-]+=[a-f0-9]{64}$/;
export function bindSuccessorProbes({fetcher,observe,queryD1,queryD1Batch,queryD1Metered=false,clock=Date.now}){
 check([fetcher,observe,queryD1,clock].every(f=>typeof f==='function'),'live successor probe operations unavailable');
 const credentials=new Map();
 function guard(t){
  const suffix=t.intent?.workerName?.match(/^station-arena-isolated-([a-f0-9]{6,16})$/)?.[1];
  check(suffix&&t.intent.origin==='https://'+t.intent.workerName+'.kostasfoskolakis19.workers.dev'&&
   typeof t.id==='string'&&t.id.startsWith('SA-V2-LIVE-')&&t.release?.appSource===release.appSource&&
   t.workerId&&t.workerId!==t.production?.workerId&&uuid.test(t.d1Id??'')&&t.d1Id!==t.production?.d1Id&&
   t.doId&&t.doId!==t.production?.doId&&t.attempts===1&&['PROVIDER','FIXTURE'].includes(t.mode),'invalid isolated regression transaction');
 }
 const meter=(t,c,kind)=>{if(t.mode==='PROVIDER'){check(typeof c?.account==='function'&&!c.signal?.aborted,'probe transport accounting required');c.account(kind);}};
 async function scope(t,version,publicNeeded,context){
  guard(t);
  check(clock()+8000<Math.min(t.exposureEndsAt,t.cleanupDeadline),'insufficient authorized probe time');
  if(t.mode==='PROVIDER')check(typeof context?.account==='function'&&!context.signal?.aborted,'probe transport accounting required');
  const o=await observe(t,context);
  check(o?.transaction===t.id&&o.workerId===t.workerId&&o.accountId===t.production.accountId&&o.d1Id===t.d1Id&&
   o.doId===t.doId&&o.versionId===version&&o.syntheticOnly===true&&o.independentOwnerAndBindings===true&&
   o.noOtherIngress===true&&o.previewsEnabled===false&&(!publicNeeded||o.hostnameEnabled===true),'independent provider probe scope changed');
 }
 const api=async(t,version,path,{data,c,status=200}={},context)=>{
  check(/^(?:register\/prepare|login|me|resume|v8\/arena-lobbies\/[0-9a-f]{24}(?:\/(?:adopt|presence|ready|rematch|round))?|rooms\/[0-9a-f]{24}\/answer|practice\/(?:new|answer)|exams\/start|exams\/[a-f0-9-]{36}(?:\/answer)?)$/.test(path),'unsupported probe path');
  check(c===undefined||cookie.test(c),'invalid probe session');
  await scope(t,version,true,context);
  meter(t,context,'workerHttp');
  const url=t.intent.origin+'/api/'+path;
  const r=await fetcher(url,{method:data===undefined?'GET':'POST',redirect:'error',cache:'no-store',signal:AbortSignal.timeout(8000),
   headers:{...(data===undefined?{}:{Origin:t.intent.origin,'Content-Type':'application/json'}),...(c?{Cookie:c}:{})},
   body:data===undefined?undefined:JSON.stringify(data)},context);
  check(r?.status===status&&r.redirected===false&&r.url===url,'unexpected isolated HTTP response for '+path.split('/')[0]);
  const raw=await r.text();check(raw.length<750000,'isolated API response exceeds bound');
  const obj=JSON.parse(raw);
  return {obj,session:r.headers.get('set-cookie')?.split(';')[0]};
 };
 const query=async(t,context,sql,...params)=>{
  // The caller supplies only the fixed, parameterized statements below. A
  // separate connector verifies exact D1 identity immediately before execution.
  await scope(t,t.managedVersion,false,context);
  if(!queryD1Metered){meter(t,context,'cloudflareApi');meter(t,context,'d1Operations');}
  const r=await queryD1(t,sql,params,context);
  check(r?.success===true&&Array.isArray(r.results)&&r.results.length<=1000,'D1 probe result unavailable');
  return r.results;
 };
 const register=async(t,name,context)=>{
  const {session}=await api(t,t.managedVersion,'register/prepare',{data:{}},context);
  check(cookie.test(session??''),'registration cookie unavailable');
  const w=await api(t,t.managedVersion,'login',{data:{name},c:session},context);
  check(cookie.test(w.session??'')&&uuid.test(w.obj?.profile?.id??''),'synthetic registration receipt invalid');
  return {c:w.session,id:w.obj.profile.id};
 };
 const runSuccessorScenarios=async(t,context)=>{
  guard(t);check(t.phase==='BROWSER_VERIFIED'&&!credentials.has(t.id),'regression phase already used or not eligible');
  const q=(t,sql,...params)=>query(t,context,sql,...params);
  const bank=await q(t,"SELECT id,enabled FROM questions WHERE id GLOB 'sa-v2-synth-[0-7]' AND source GLOB 'SYNTHETIC-*' ORDER BY id");
  check(bank.length===8&&bank.every(x=>x.enabled===1),'exact synthetic fixture bank missing');
  const [a,b]=await Promise.all([register(t,'Synthetic DOT probe Alpha',context),register(t,'Synthetic DOT probe Beta',context)]);
  const code=randomBytes(12).toString('hex'),root='v8/arena-lobbies/'+code,expired=clock()-86460000;
  const post=async(path,data,who=a,status=200)=>(await api(t,t.managedVersion,path,{data,c:who.c,status},context)).obj;
  const get=async(path,who=a,status=200)=>(await api(t,t.managedVersion,path,{c:who.c,status},context)).obj;
  const facts={};
  const pass=(k,obj)=>facts[k]={pass:true,evidenceHash:digest(obj)};
  const ready=async epoch=>{for(const who of [a,b]){await post(root+'/presence',{},who);await post(root+'/ready',{epoch},who);}};
  try{
   await q(t,"INSERT INTO rooms(id,host,created,status,round,deadline) VALUES(?,?,?,'active',1,?)",code,a.id,expired,expired);
   await q(t,'INSERT INTO members(room_id,player_id) VALUES(?,?),(?,?)',code,a.id,code,b.id);
   const historical=await q(t,'SELECT * FROM rooms WHERE id=?',code);check(historical.length===1,'expired room fixture missing');
   const lobby=await post(root+'/adopt',{});check(lobby.code===code&&lobby.legacyBusy===0,'expired match still blocks lobby');
   await ready(lobby.readyEpoch);
   const rematch=await post(root+'/rematch',{revision:lobby.revision,operationId:randomUUID()});
   check(rematch.code===code&&roomId.test(rematch.matchId??'')&&rematch.matchId!==code,'same-code rematch did not create an isolated match');
   const legacy=await q(t,'SELECT state FROM arena_matches WHERE id=?',code);
   check(legacy[0]?.state==='abandoned','old match container not abandoned');
   pass('expiredLegacyRematch',{sameLobby:true,newMatch:true,oldWrapper:legacy[0].state});
   const match=rematch.matchId;
   const action=(act,round,generation,who=a,status=200,operationId=randomUUID())=>post(root+'/round',{operationId,matchId:match,action:act,round,generation},who,status);
   const opened=await action('open',0,0);
   check(opened.round===1&&opened.generation===1,'new round did not open');
   const oldQ=(await q(t,'SELECT question_id FROM room_rounds WHERE room_id=? AND round=1',match))[0]?.question_id;
   const other=bank.find(x=>x.id!==oldQ)?.id;
   check(bank.some(x=>x.id===oldQ)&&other,'round selected outside synthetic bank');
   const overdue=clock()-1000;
   await q(t,'UPDATE rooms SET deadline=? WHERE id=?',overdue,match);
   await q(t,'UPDATE arena_match_round_lifecycle SET deadline=? WHERE match_id=? AND round=1',overdue,match);
   const paused=await action('deadline',1,1,b);check(paused.phase==='paused','unanswered round did not pause');
   await q(t,"UPDATE questions SET enabled=0 WHERE id GLOB 'sa-v2-synth-[0-7]' AND source GLOB 'SYNTHETIC-*'");
   await ready(paused.readyEpoch);
   const op=randomUUID(),unavailable=await action('resume',1,1,a,409,op);
   check(unavailable.code==='QUESTION_BANK_UNAVAILABLE'&&(await get(root)).phase==='paused','empty bank should preserve the paused round');
   pass('emptyBankPauses',{code:unavailable.code,phase:'paused'});
   await q(t,"UPDATE questions SET enabled=1 WHERE id=? AND source GLOB 'SYNTHETIC-*'",other);
   const reopened=await action('resume',1,1,a,200,op), replay=await action('resume',1,1,a,200,op);
   const fresh=(await q(t,'SELECT question_id FROM room_rounds WHERE room_id=? AND round=1',match))[0]?.question_id;
   check(reopened.round===1&&reopened.generation===2&&replay.generation===2&&fresh===other,'same-round replacement failed');
   pass('withdrawnRoundRecovery',{sameRound:true,generation:2,replacementVerified:true});
   const answer={round:1,generation:2,option:'a'};
   await post('rooms/'+match+'/answer',answer,b);await post('rooms/'+match+'/answer',answer,b);
   const answers=(await q(t,'SELECT COUNT(*) n FROM attempts WHERE room_id=? AND round=1 AND player_id=?',match,b.id))[0]?.n;
   const events=(await q(t,'SELECT COUNT(*) n FROM room_events WHERE room_id=? AND operation=?',match,'arena-round:'+op))[0]?.n;
   const scoring=(await q(t,'SELECT COUNT(*) n FROM room_events WHERE room_id=? AND operation=?',match,'answer:1:'+b.id))[0]?.n;
   check(answers===1&&events===1&&scoring===1,'duplicate room score or event');
   pass('idempotentScoreAndEvents',{answers,events,scoring});
   const restored=await get(root,b),profile=await get('me',b);
   check(restored.code===code&&restored.matchId===match&&restored.generation===2&&profile.profile?.id===b.id,'same authenticated state not recoverable');
   pass('exactStateRecovery',{exactLobby:true,exactMatch:true,exactProfile:true,round:restored.round,generation:restored.generation});
   await q(t,"UPDATE questions SET enabled=1 WHERE id GLOB 'sa-v2-synth-[0-7]' AND source GLOB 'SYNTHETIC-*'");
   const practice=await post('practice/new',{operationId:randomUUID()},a);
   check(uuid.test(practice.id??''),'practice receipt invalid');
   const pq=(await q(t,'SELECT question_id FROM practice WHERE id=?',practice.id))[0]?.question_id;
   check(bank.some(x=>x.id===pq),'practice selected a non-synthetic question');
   await q(t,"UPDATE questions SET enabled=0 WHERE id=? AND source GLOB 'SYNTHETIC-*'",pq);
   const blocked=await post('practice/answer',{id:practice.id,option:'a'},a,409);
   check(blocked.code==='QUESTION_WITHDRAWN'&&(await q(t,'SELECT COUNT(*) n FROM attempts WHERE id=?',practice.id))[0]?.n===0,'withdrawn practice caused scoring');
   pass('practiceEligibility',{code:blocked.code,attempts:0});
   await q(t,"UPDATE questions SET enabled=1 WHERE id=? AND source GLOB 'SYNTHETIC-*'",pq);
   const exam=await post('exams/start',{},a);check(uuid.test(exam.id??''),'exam receipt invalid');
   await post('exams/'+exam.id+'/answer',{position:1,option:'a'});
   const eq=(await q(t,'SELECT question_id FROM exam_items WHERE exam_id=? AND position=2',exam.id))[0]?.question_id;
   check(bank.some(x=>x.id===eq),'exam selected a non-synthetic question');
   await q(t,"UPDATE questions SET enabled=0 WHERE id=? AND source GLOB 'SYNTHETIC-*'",eq);
   await get('exams/'+exam.id,a,409);
   check((await get('resume')).examId===null,'withdrawn exam still blocks practice/resume');
   const next=await post('exams/start',{},a);
   const existing=(await q(t,'SELECT COUNT(*) n FROM exam_answers WHERE exam_id=?',exam.id))[0]?.n;
   check(next.id!==exam.id&&existing===1,'historical exam answers or replacement differ');
   pass('examEligibility',{originalAnswers:existing,replaced:true});
   await q(t,"UPDATE questions SET enabled=1 WHERE id=? AND source GLOB 'SYNTHETIC-*'",eq);
   const after=await q(t,'SELECT * FROM rooms WHERE id=?',code);
   const restoredBank=await q(t,"SELECT id,enabled FROM questions WHERE id GLOB 'sa-v2-synth-[0-7]' AND source GLOB 'SYNTHETIC-*' ORDER BY id");
   check(digest(after)===digest(historical)&&digest(restoredBank)===digest(bank)&&
    (await q(t,'PRAGMA foreign_key_check')).length===0,'historical fixture integrity differs');
   pass('historyUnchanged',{exactLegacyFixture:true,exactQuestionBank:true,foreignKeyFailures:0});
   check(regressionNames.every(k=>facts[k]?.pass===true),'missing regression');
   const result={transaction:t.id,workerId:t.workerId,d1Id:t.d1Id,doId:t.doId,versionId:t.managedVersion,syntheticOnly:true,scenarios:facts};
   credentials.set(t.id,{code,match,c:b.c,profile:b.id,legacyDigest:digest(historical),bankDigest:digest(bank),other,operation:op,practiceId:practice.id,examId:exam.id,replacementExamId:next.id,result:structuredClone(result)});
   return result;
  }catch(e){credentials.delete(t.id);throw e;}
 };
 // Independent primary readback of durable regression postconditions.
 // Transient failures/denials were checked by the actual authenticated HTTP
 // responses above; no mutation or test scenario is replayed for settlement.
 const verifySuccessorSettlement=async(t,result,context)=>{
  guard(t);check(t.phase==='BROWSER_VERIFIED','wrong regression settlement phase');
  const d=credentials.get(t.id);check(d&&(!result||digest(result)===digest(d.result)),'completed regression evidence unavailable or changed');
  const statements=[
   {sql:"SELECT id,enabled FROM questions WHERE id GLOB 'sa-v2-synth-[0-7]' AND source GLOB 'SYNTHETIC-*' ORDER BY id",params:[]},
   {sql:'SELECT * FROM rooms WHERE id=?',params:[d.code]},
   {sql:'SELECT state FROM arena_matches WHERE id=?',params:[d.code]},
   {sql:'SELECT question_id FROM room_rounds WHERE room_id=? AND round=1',params:[d.match]},
   {sql:'SELECT COUNT(*) n FROM attempts WHERE room_id=? AND round=1 AND player_id=?',params:[d.match,d.profile]},
   {sql:'SELECT COUNT(*) n FROM room_events WHERE room_id=? AND operation=?',params:[d.match,'arena-round:'+d.operation]},
   {sql:'SELECT COUNT(*) n FROM room_events WHERE room_id=? AND operation=?',params:[d.match,'answer:1:'+d.profile]},
   {sql:'SELECT COUNT(*) n FROM attempts WHERE id=?',params:[d.practiceId]},
   {sql:'SELECT COUNT(*) n FROM exam_answers WHERE exam_id=?',params:[d.examId]},
   {sql:'SELECT id FROM exams WHERE id=?',params:[d.replacementExamId]},
   {sql:'PRAGMA foreign_key_check',params:[]}
  ];
  let rows;
  if(typeof queryD1Batch==='function'){
   await scope(t,t.managedVersion,false,context);
   if(!queryD1Metered){meter(t,context,'cloudflareApi');for(const _ of statements)meter(t,context,'d1Operations');}
   const r=await queryD1Batch(t,statements,context);
   check(Array.isArray(r)&&r.length===statements.length&&r.every(x=>x?.success===true&&Array.isArray(x.results)&&x.results.length<=1000),'D1 settlement batch unavailable');
   rows=r.map(x=>x.results);
  }else{
   rows=[];for(const x of statements)rows.push(await query(t,context,x.sql,...x.params));
  }
  const [bank,history,legacy,round,answers,events,scoring,practice,exam,replacement,foreignKeys]=rows;
  check(digest(bank)===d.bankDigest&&digest(history)===d.legacyDigest&&legacy[0]?.state==='abandoned'&&round[0]?.question_id===d.other&&
   answers[0]?.n===1&&events[0]?.n===1&&scoring[0]?.n===1&&practice[0]?.n===0&&exam[0]?.n===1&&replacement[0]?.id===d.replacementExamId&&
   foreignKeys.length===0,'independent durable successor postconditions differ');
  return structuredClone(d.result);
 };
 // Run while the same authorized staging hostname is temporarily accessible
 // and before lifting the fence. The invocation port owns closing ingress.
 const fencedRuntimeProbe=async(t,version,role,context)=>{
  check(role==='rollback'||role==='managed','exact fenced runtime role required');
  const d=credentials.get(t.id);check(d,'authenticated synthetic runtime state missing');
  const lobby=(await api(t,version,'v8/arena-lobbies/'+d.code,{c:d.c},context)).obj;
  const who=(await api(t,version,'me',{c:d.c},context)).obj;
  const denied=(await api(t,version,'rooms/'+d.match+'/answer',{c:d.c,data:{round:lobby.round,generation:lobby.generation,option:'a'},status:503},context)).obj;
  const exact=await api(t,version,'v8/arena-lobbies/'+d.code,{c:d.c},context);
  const safeDenial=role==='rollback'?denied.code==='MULTIPLAYER_READ_ONLY':
   denied.code==='ARENA_TEMPORARILY_UNAVAILABLE'||(denied.code===undefined&&denied.error==='Service temporarily unavailable');
  check(lobby.code===d.code&&lobby.matchId===d.match&&who.profile?.id===d.profile&&safeDenial&&
   ['code','matchId','round','generation','phase','revision'].every(k=>exact.obj[k]===lobby[k]),'fenced runtime cannot read exact state or deny writes');
  return {versionId:version,exactLobby:true,exactMatch:true,exactProfile:true,readOnlyVerified:true};
 };
 return {runSuccessorScenarios,verifySuccessorSettlement,fencedRuntimeProbe};
}
