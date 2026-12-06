// Targeted acceptance of authorized educational content, not a deployment or load attack.
// Public output is aggregate only. Never log response bodies, options, feedback, session cookies or answer keys.
import {setTimeout as sleep} from 'node:timers/promises';
import {pathToFileURL} from 'node:url';
const base='https://station-arena-new.kostasfoskolakis19.workers.dev';
if(process.env.SA_LIVE_APPROVED!=='1'||process.env.SA_DEPLOYMENT_ORIGIN!==base)throw Error('Explicit live admission required');
const {default:WebSocket}=await import(pathToFileURL(process.env.SA_WS_MODULE).href);
const N=25,prefix='SAEduV5Check20261206',clients=[],cookies=[],kinds=new Set(),categories=new Set(),roundLatencies=[],answerLatencies=[];
let stage='bootstrap',failure=null,requests=0,gets=0,posts=0,upgrades=0,frames=0,logicalEvents=0,roomId=null,examAnswers=0,practiceAnswers=0,correctPractice=0,wrongPractice=0,reviewVerified=false,interruptionRecovered=false,duplicateAcks=0;
const check=(x,code)=>{if(!x)throw Error(code)};
const budget=()=>{if(failure)throw failure;if(requests>=1600)throw Error('bounded_reserve_reached')};
async function until(test,timeout=30000){const end=Date.now()+timeout;while(!test()){budget();if(Date.now()>end)throw Error('authoritative_state_timeout');await sleep(25)}budget()}
async function call(path,body,cookie,status=200){
 budget();requests++;body===undefined?gets++:posts++;
 let r;try{r=await fetch(base+'/api/'+path,{method:body===undefined?'GET':'POST',redirect:'error',signal:AbortSignal.timeout(20000),headers:{...(body===undefined?{}:{Origin:base,'Content-Type':'application/json'}),...(cookie?{Cookie:cookie}:{})},body:body===undefined?undefined:JSON.stringify(body)})}catch{throw Error('http_transport_failure')}
 check(r.status===status,'http_status_'+r.status+'_expected_'+status);check(r.headers.get('cache-control')==='no-store','api_cache_boundary');
 const data=await r.json(),setCookie=r.headers.get('set-cookie');return {data,cookie:setCookie?.split(';')[0],setCookie};
}
function question(q){
 check(q&&/^om-\d+$/.test(q.id),'non_educational_question');
 check(Object.keys(q).every(k=>['id','categoryId','difficulty','prompt','options','kind'].includes(k)),'public_question_whitelist');
 check(typeof q.prompt?.el==='string'&&q.prompt.el.trim()&&typeof q.prompt?.en==='string'&&q.prompt.en.trim(),'bilingual_prompt');
 check(Object.keys(q.prompt).every(k=>['el','en'].includes(k)),'localized_prompt_whitelist');
 check(Array.isArray(q.options)&&q.options.length>=2&&new Set(q.options.map(o=>o.id)).size===q.options.length,'option_integrity');
 for(const o of q.options){check(Object.keys(o).every(k=>['id','text'].includes(k))&&typeof o.id==='string'&&typeof o.text?.el==='string'&&typeof o.text?.en==='string'&&Object.keys(o.text).every(k=>['el','en'].includes(k)),'public_option_whitelist')}
 const kind=q.kind??(q.options.length===2?'binary':'single');check(['single','binary','multiple','sequence'].includes(kind),'question_format');kinds.add(kind);return q;
}
function choose(q,i=0){question(q);const ids=q.options.map(o=>o.id);return q.kind==='sequence'?(i%2?ids.slice().reverse():ids):q.kind==='multiple'?(i%2?ids.slice(0,2):[ids[0]]):ids[i%ids.length]}
function grade(q,selected,feedback){const key=q.kind?feedback.correctOptionIds:[feedback.correctOptionId],given=q.kind?selected:[selected];check(Array.isArray(key)&&key.length>0&&key.every(k=>q.options.some(o=>o.id===k)),'feedback_key_shape');const equal=q.kind==='multiple'?given.length===key.length&&given.every(k=>key.includes(k)):given.length===key.length&&given.every((k,i)=>k===key[i]);check(feedback.attempt.correct===equal&&feedback.attempt.points===(equal?80+40*q.difficulty:0)&&feedback.attempt.questionId===q.id,'authoritative_practice_grade');check(typeof feedback.explanation?.el==='string'&&typeof feedback.explanation?.en==='string','bilingual_feedback');return {correct:equal,key:q.kind?key:key[0]}}
async function practice(c,cat,review=false,key=null,expectedId=null){
 const {data:r}=await call('practice/new',{category:cat,review},c.cookie);question(r.question);check(!cat||r.question.categoryId===cat,'category_mismatch');if(expectedId)check(r.question.id===expectedId,'mistake_review_question');categories.add(r.question.categoryId);
 const selected=key??choose(r.question,c.index),result=(await call('practice/answer',{id:r.id,option:selected},c.cookie)).data,verified=grade(r.question,selected,result);practiceAnswers++;if(verified.correct)correctPractice++;else wrongPractice++;return {question:r.question,...verified};
}
function profile(p,c){check(p.profile.id===c.id,'profile_identity');check(p.counts.length===12&&p.counts.reduce((n,x)=>n+x.n,0)===196,'enabled_bank_profile_count');check(Array.isArray(p.attempts)&&Array.isArray(p.mastered)&&Number.isInteger(p.totals.attempts)&&p.totals.xp>=0,'profile_shape');check(p.attempts.every(a=>Object.keys(a).every(k=>['id','questionId','categoryId','correct','points','created','responseMs','completedAt'].includes(k))),'profile_attempt_whitelist');return p}
function apply(c,view){check(view.id===c.room&&view.realtime===true&&Number.isSafeInteger(view.revision),'room_snapshot');if(view.question)question(view.question);check(view.players.every(p=>Object.keys(p).every(k=>['id','name','points','answered'].includes(k))),'room_player_whitelist');if(!c.view||view.revision>=c.view.revision)c.view=view}
async function refresh(c){apply(c,(await call('rooms/'+c.room,undefined,c.cookie)).data)}
async function connect(c){
 budget();requests++;upgrades++;const ws=new WebSocket(base.replace('https:','wss:')+'/api/rooms/'+c.room+'/events',{origin:base,headers:{Cookie:c.cookie},handshakeTimeout:15000});
 c.socket=ws;c.ready=false;c.closed=false;c.chain=Promise.resolve();
 ws.on('error',()=>{if(c.socket===ws&&!c.intentional&&!c.revoking)failure=Error('unexpected_websocket_error')});
 ws.on('close',()=>{if(c.socket===ws){c.closed=true;if(!c.intentional&&!c.revoking&&c.view?.status!=='finished')failure=Error('unexpected_websocket_close')}});
 ws.on('message',raw=>{frames++;c.chain=c.chain.then(async()=>{
  if(c.socket!==ws)return;const f=JSON.parse(raw.toString());check(f.version===1&&f.room===c.room,'frame_identity');
  if(f.kind==='snapshot'){check(f.revision===f.snapshot.revision,'initial_revision');apply(c,f.snapshot);c.ready=true;return}
  check(f.kind==='events'&&Array.isArray(f.events)&&f.events.length,'event_shape');logicalEvents+=f.events.length;
  for(const e of f.events){check(!Object.hasOwn(e,'answer')&&!Object.hasOwn(e,'points')&&!Object.hasOwn(e,'correctOptionIds'),'event_secret_boundary');if(e.revision<=c.view.revision)continue;
   if(e.revision!==c.view.revision+1||e.kind==='round'){await refresh(c);check(c.view.revision>=e.revision,'journal_gap');continue}
   if(e.kind==='answered'){check(e.round===c.view.round,'answered_round');c.view={...c.view,revision:e.revision,players:c.view.players.map(p=>p.id===e.playerId?{...p,answered:1}:p)}}
   else if(e.kind==='membership'){check(c.view.status==='lobby','membership_state');c.view={...c.view,revision:e.revision,players:[...c.view.players,{id:e.playerId,name:e.playerName,points:0,answered:0}]}}
   else throw Error('unknown_event');
  }
 }).catch(()=>{failure=Error('frame_reconciliation_failure')})});await until(()=>c.ready);return c;
}
async function disconnect(c){c.intentional=true;c.socket.close(1000,'Bounded validation interruption');await until(()=>c.closed);await c.chain;c.intentional=false}
async function deniedUpgrade(room,cookie,origin,status){budget();requests++;upgrades++;await new Promise((ok,no)=>{const ws=new WebSocket(base.replace('https:','wss:')+'/api/rooms/'+room+'/events',{origin,headers:cookie?{Cookie:cookie}:{},handshakeTimeout:12000});ws.on('unexpected-response',(_,res)=>{res.resume();if(res.statusCode===status)ok();else no(Error('upgrade_denial_status_'+res.statusCode))});ws.on('open',()=>{ws.close();no(Error('unauthorized_upgrade_opened'))});ws.on('error',()=>no(Error('upgrade_denial_transport')));})}
try{
 stage='login_and_isolation';
 await call('me',undefined,undefined,401);
 const login=await Promise.all(Array.from({length:N},(_,i)=>call('login',{name:prefix+(i<2?'Same':String(i+1))})));
 for(let i=0;i<N;i++){const l=login[i];check(l.cookie?.startsWith('__Host-sa_new_session=')&&/HttpOnly/i.test(l.setCookie)&&/Secure/i.test(l.setCookie)&&/SameSite=Strict/i.test(l.setCookie),'secure_session_cookie');cookies.push(l.cookie);clients.push({id:l.data.profile.id,cookie:l.cookie,index:i,view:null,intentional:false,revoking:false})}
 check(new Set(clients.map(c=>c.id)).size===25,'same_name_identity_collision');
 const initial=await Promise.all(clients.map(async c=>profile((await call('me',undefined,c.cookie)).data,c)));check(initial.every(p=>p.totals.attempts===0&&p.totals.correct===0&&p.totals.xp===0),'new_session_history_leak');
 const cats=initial[0].counts.map(c=>c.category);check(new Set(cats).size===12,'category_count');
 await call('admin',undefined,cookies[0],404);
 stage='category_practice_and_review';
 // A practice ID belongs to one participant; another authenticated session cannot submit it.
 const owned=(await call('practice/new',{category:cats[0],review:false},cookies[0])).data;question(owned.question);
 await call('practice/answer',{id:owned.id,option:choose(owned.question)},cookies[1],404);
 const p0=(await call('practice/answer',{id:owned.id,option:choose(owned.question)},cookies[0])).data;const g0=grade(owned.question,choose(owned.question),p0);practiceAnswers++;if(g0.correct)correctPractice++;else wrongPractice++;categories.add(cats[0]);
 const outcomes=[{c:clients[0],question:owned.question,...g0},...await Promise.all(cats.slice(1).map(async(cat,i)=>({c:clients[i+1],...await practice(clients[i+1],cat)})))];
 let mistake=outcomes.find(x=>!x.correct);
 // Bounded retry only if all 12 first submissions happened to be correct.
 for(let i=0;!mistake&&i<6;i++){const c=clients[12+i];const x=await practice(c,cats[i]);if(!x.correct)mistake={c,...x}}
 check(mistake,'no_mistake_sample');
 const repaired=await practice(mistake.c,mistake.question.categoryId,true,mistake.key,mistake.question.id);check(repaired.correct,'review_correctness');reviewVerified=true;
 const mastered=profile((await call('me',undefined,mistake.c.cookie)).data,mistake.c);check(mastered.mastered.some(x=>x.id===mistake.question.id)&&mastered.totals.correct>=1&&mastered.totals.xp>=120,'mastery_xp_persistence');
 check(categories.size===12,'all_category_challenges');
 stage='examinations';
 const exams=await Promise.all(clients.map(c=>call('exams/start',{},c.cookie).then(x=>x.data)));
 await call('practice/new',{category:null,review:false},cookies[0],409);
 for(let pos=1;pos<=5;pos++){
  await Promise.all(clients.map(async(c,i)=>{const ex=exams[i];check(ex.status==='active'&&ex.position===pos&&ex.total===5&&ex.answered===pos-1,'exam_position');question(ex.question);const next=(await call('exams/'+ex.id+'/answer',{position:pos,option:choose(ex.question,i+pos)},c.cookie)).data;examAnswers++;check(next.answered===pos&&next.total===5&&next.correct<=pos&&next.points<=200*pos,'exam_authoritative_totals');if(pos===5)check(next.status==='finished'&&next.question===null,'exam_completion');else question(next.question);exams[i]=next;}));
 }
 // Binary is the single-choice transport with two choices; target its actual educational categories if random exams did not sample it.
 for(let i=0;!kinds.has('binary')&&i<8;i++){const c=clients[i];await practice(c,i%2?'payments':'standards');}
 // The existing question selection is randomized; a bounded additional sample is allowed only for a missing format.
 for(let j=0;(!kinds.has('sequence')||!kinds.has('multiple'))&&j<3;j++){const c=clients[20+j];let ex=(await call('exams/start',{},c.cookie)).data;for(let pos=1;pos<=5;pos++){question(ex.question);ex=(await call('exams/'+ex.id+'/answer',{position:pos,option:choose(ex.question,pos)},c.cookie)).data;examAnswers++;}check(ex.status==='finished','additional_exam_completion');}
 check(['single','binary','multiple','sequence'].every(k=>kinds.has(k)),'actual_format_coverage');
 const preRoom=await Promise.all(clients.map(async c=>profile((await call('me',undefined,c.cookie)).data,c)));check(preRoom.every(p=>p.totals.attempts>=5&&p.attempts.length===p.totals.attempts),'exam_history_persisted');
 console.log(JSON.stringify({scenario:'live_education_solo_exam',result:'PASS',participants:N,categories:categories.size,formats:[...kinds].sort(),practiceAnswers,correctPractice,wrongPractice,examAnswers,mistakeReview:reviewVerified,mastery:'PASS',profileIsolation:'PASS',examPracticeIsolation:'PASS',publicDto:'PASS'}));
 stage='multiplayer_join';
 roomId=(await call('rooms/create',{},cookies[0])).data.id;check(/^[a-f0-9]{24}$/.test(roomId),'room_id');
 for(const c of clients){c.room=roomId;c.view=null;}
 await call('rooms/'+roomId,undefined,cookies[24],404);
 await deniedUpgrade(roomId,undefined,base,401);await deniedUpgrade(roomId,cookies[24],base,404);await deniedUpgrade(roomId,cookies[0],'https://example.invalid',403);
 await connect(clients[0]);await Promise.all(clients.slice(1).map(c=>call('rooms/join',{id:roomId},c.cookie)));await until(()=>clients[0].view.players.length===25);
 await Promise.all(clients.slice(1).map(connect));await until(()=>clients.every(c=>c.view.players.length===25&&c.view.revision===25));
 const started=Date.now();check(clients.every(c=>c.socket.readyState===WebSocket.OPEN),'concurrent_25_open');
 stage='multiplayer_rounds';
 for(let round=1;round<=5;round++){
  let t=Date.now();await call('rooms/'+roomId+'/advance',{round:round-1},cookies[0]);await until(()=>clients.every(c=>c.view?.round===round));roundLatencies.push(Date.now()-t);
  const interrupted=round===3?clients[1]:null;if(interrupted)await disconnect(interrupted);
  t=Date.now();await Promise.all(clients.map(async c=>{const r=(await call('rooms/'+roomId+'/answer',{round,option:choose(c.view.question,c.index+round)},c.cookie)).data;check(Object.keys(r).length===1&&r.accepted===true,'answer_ack_boundary')}));
  const duplicate=(await call('rooms/'+roomId+'/answer',{round,option:choose(clients[0].view.question,round)},cookies[0])).data;check(duplicate.accepted===true,'idempotent_ack');duplicateAcks++;
  if(interrupted){await connect(interrupted);await until(()=>interrupted.view.players.every(p=>p.answered));interruptionRecovered=true}
  await until(()=>clients.every(c=>c.view?.round===round&&c.view.players.every(p=>p.answered)));answerLatencies.push(Date.now()-t);
 }
 await call('rooms/'+roomId+'/advance',{round:5},cookies[0]);await until(()=>clients.every(c=>c.view.status==='finished'));
 check(interruptionRecovered&&clients.every(c=>c.view.revision===156&&c.view.players.length===25),'final_journal_revision');
 const finalView=clients[0].view.players.map(x=>({id:x.id,points:x.points})).sort((a,b)=>a.id.localeCompare(b.id));
 check(clients.every(c=>JSON.stringify(c.view.players.map(x=>({id:x.id,points:x.points})).sort((a,b)=>a.id.localeCompare(b.id)))===JSON.stringify(finalView)),'leaderboard_convergence');
 stage='multiplayer_progress';
 const after=await Promise.all(clients.map(async c=>profile((await call('me',undefined,c.cookie)).data,c)));
 check(after.every((p,i)=>p.totals.attempts===preRoom[i].totals.attempts+5&&p.totals.xp===preRoom[i].totals.xp+finalView.find(x=>x.id===p.profile.id).points),'history_and_xp_room_reconciliation');
 console.log(JSON.stringify({result:'PASS',scenario:'live_educational_realtime_25',participants:N,rounds:5,expectedUniqueAnswers:125,journalRevision:156,duplicateAcks,leaderboard:'PASS',profileHistory:'PASS',elapsedMs:Date.now()-started,roundLatencyMaxMs:Math.max(...roundLatencies),answerLatencyMaxMs:Math.max(...answerLatencies),requests,gets,posts,upgrades,frames,logicalEvents,interruptionRecovered,concurrent25Open:true,production:true}));
 stage='active_room_security';
 for(const c of clients){c.intentional=true;try{c.socket?.close(1000,'Completed validation match')}catch{}}
 const a=clients[0],b=clients[1];const recoveryId=(await call('rooms/create',{},a.cookie)).data.id;await call('rooms/join',{id:recoveryId},b.cookie);
 for(const c of [a,b]){c.room=recoveryId;c.view=null;c.intentional=false;c.revoking=false;}await Promise.all([connect(a),connect(b)]);
 await call('rooms/'+recoveryId+'/advance',{round:0},a.cookie);await until(()=>a.view.round===1&&b.view.round===1);
 b.intentional=true;b.socket.send(JSON.stringify({kind:'answer',points:999}));await until(()=>b.closed);b.intentional=false;await connect(b);
 b.revoking=true;await call('logout',{},b.cookie);await until(()=>b.closed);await call('me',undefined,b.cookie,401);await deniedUpgrade(recoveryId,b.cookie,base,401);
 console.log(JSON.stringify({result:'PASS',scenario:'live_educational_security',sameNameIsolation:'PASS',crossSessionPractice:'DENIED',anonymousRoomUpgrade:'DENIED',foreignRoom:'DENIED',foreignOrigin:'DENIED',clientEventInjection:'DENIED',logoutRevocation:'PASS',preAnswerKeyExposure:'NONE',production:true,requests}));
}catch(e){console.error(JSON.stringify({result:'FAIL',stage,code:/^[a-zA-Z0-9_]+$/.test(String(e.message))?String(e.message):'sanitized_failure',requests}));process.exitCode=1}
finally{for(const c of clients){c.intentional=true;try{c.socket?.close(1000,'Validation ended')}catch{}}await Promise.allSettled(cookies.map(cookie=>fetch(base+'/api/logout',{method:'POST',redirect:'error',signal:AbortSignal.timeout(8000),headers:{Origin:base,Cookie:cookie,'Content-Type':'application/json'},body:'{}'})))}
