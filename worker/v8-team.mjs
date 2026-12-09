// Registry-gated collaboration. Real/test scope derives only from verified provenance.
// No cross-profile history, scores, credentials, answers, or individual performance leaderboard.
import {httpErrorResponse,verifyDatabase,auth,body,cookie,hash,json,HttpError} from './index.mjs';
import {isOperationId,reserveMutation} from './v8-personal.mjs';
const q=(db,sql,...args)=>db.prepare(sql).bind(...args);
const first=(db,sql,...args)=>q(db,sql,...args).first();
const all=async(db,sql,...args)=>(await q(db,sql,...args).all()).results;
const fail=(s,m)=>{throw new HttpError(s,m)};
const eligible="SELECT 1 FROM v8_participant_registry r JOIN players p ON p.id=r.player_id JOIN participant_provenance v ON v.player_id=r.player_id WHERE r.player_id=? AND r.state='active' AND p.active=1 AND v.classification=?";
async function membership(db,p){
 const m=await first(db,"SELECT r.role,v.classification scope,COALESCE(f.share_contributions,0) can_share FROM v8_participant_registry r JOIN players p ON p.id=r.player_id JOIN participant_provenance v ON v.player_id=r.player_id LEFT JOIN v8_preferences f ON f.player_id=r.player_id WHERE r.player_id=? AND r.state='active' AND p.active=1 AND v.classification IN('real','test')",p.id);
 if(!m)fail(403,'Approved team membership required');
 return m;
}
function cleanText(x,max,required=false){
 if(typeof x!=='string'||x.length>max||/[\p{Cf}\u0000-\u0008\u000b-\u001f\u007f]/u.test(x))fail(400,'Invalid content');
 const s=x.trim().normalize('NFC');if(required&&!s)fail(400,'Required content');return s;
}
// Group by the successor marker without reclassifying real or test provenance.
const boundary=(alias,m)=>!m.marker?'':m.open
 ? " AND EXISTS(SELECT 1 FROM v8_participant_registry gate WHERE gate.player_id="+alias+" AND gate.evidence_ref='sa-v82:open-name:v1')"
 : " AND NOT EXISTS(SELECT 1 FROM v8_participant_registry gate WHERE gate.player_id="+alias+" AND gate.evidence_ref='sa-v82:open-name:v1')";
async function overview(db,p,m,url){
 const raw=url.searchParams.get('limit')??'20';
 if(!/^\d{1,2}$/.test(raw)||Number(raw)<1||Number(raw)>40)fail(400,'Invalid team page size');
 const limit=Number(raw),cursor=url.searchParams.get('cursor');let where='',args=[m.scope,p.id,m.scope];
 if(cursor!==null){
  if(cursor.length>160)fail(400,'Invalid team cursor');let c;try{c=JSON.parse(cursor)}catch{fail(400,'Invalid team cursor')}
  if(!Array.isArray(c)||c.length!==2||!Number.isSafeInteger(c[0])||c[0]<0||typeof c[1]!=='string'||!/^[a-f0-9]{32}$/.test(c[1]))fail(400,'Invalid team cursor');
  where=' AND (i.created_at,i.id)<(?,?)';args.push(c[0],c[1]);
 }
 // The active participation registry row is already joined on the unique player key.
 // Reuse it for both counts; creator, directory, feed and visibility gates stay independent.
 const participantBoundary=!m.marker?'':m.open
  ? " AND r.evidence_ref IS 'sa-v82:open-name:v1'"
  : " AND r.evidence_ref IS NOT 'sa-v82:open-name:v1'";
 const rows=await all(db,"WITH page AS (SELECT * FROM v8_team_items i WHERE i.audience=?"+boundary("i.creator_id",m)+where.replace(/i\./g,'i.')+" ORDER BY i.created_at DESC,i.id DESC LIMIT ?) SELECT i.id,i.kind,i.title,i.description,i.target,i.state,i.created_at createdAt,i.closed_at closedAt,i.revision,COALESCE(SUM(CASE WHEN r.player_id IS NOT NULL AND p.active=1 AND v.classification=i.audience"+participantBoundary+" THEN 1 ELSE 0 END),0) joined,COALESCE(SUM(CASE WHEN r.player_id IS NOT NULL AND p.active=1 AND v.classification=i.audience AND c.completed_at IS NOT NULL"+participantBoundary+" THEN 1 ELSE 0 END),0) completed,MAX(CASE WHEN c.player_id=? THEN c.revision ELSE 0 END) ownRevision,MAX(CASE WHEN c.player_id=? THEN CASE WHEN c.completed_at IS NULL THEN 1 ELSE 2 END ELSE 0 END) ownState,MAX(CASE WHEN c.player_id=? THEN c.share ELSE 0 END) ownShare FROM page i LEFT JOIN v8_team_participation c ON c.item_id=i.id LEFT JOIN v8_participant_registry r ON r.player_id=c.player_id AND r.state='active' LEFT JOIN players p ON p.id=r.player_id LEFT JOIN participant_provenance v ON v.player_id=r.player_id GROUP BY i.id ORDER BY i.created_at DESC,i.id DESC",m.scope,...(cursor===null?[]:args.slice(3)),limit+1,p.id,p.id,p.id);
 const items=rows.slice(0,limit),last=items.at(-1);
 const directory=await all(db,"SELECT p.name displayName FROM v8_participant_registry r JOIN players p ON p.id=r.player_id JOIN participant_provenance v ON v.player_id=r.player_id WHERE r.state='active' AND p.active=1 AND v.classification=?"+boundary("p.id",m)+(m.open?" AND (p.id=? OR EXISTS(SELECT 1 FROM v8_preferences opt WHERE opt.player_id=p.id AND opt.share_contributions=1))":"")+" ORDER BY p.name COLLATE NOCASE,p.id LIMIT 250",m.scope,...(m.open?[p.id]:[]));
 const aggregate=await first(db,"SELECT COUNT(*) members,COALESCE(SUM(CASE WHEN t.attempts>0 THEN 1 ELSE 0 END),0) contributors,COALESCE(SUM(t.attempts),0) attempts,COALESCE(SUM(t.correct),0) correct,COALESCE(SUM(t.xp),0) xp FROM v8_participant_registry r JOIN players p ON p.id=r.player_id JOIN participant_provenance v ON v.player_id=r.player_id LEFT JOIN player_lifetime_totals t ON t.player_id=r.player_id WHERE r.state='active' AND p.active=1 AND v.classification=?"+boundary("p.id",m),m.scope);
 // Only opt-in self-reported collaborative completion is named. No precision timestamps.
 const feed=await all(db,"SELECT p.name displayName,i.title,strftime('%Y-%m-%d',c.completed_at/1000,'unixepoch') day FROM v8_team_participation c JOIN v8_team_items i ON i.id=c.item_id JOIN v8_participant_registry r ON r.player_id=c.player_id JOIN players p ON p.id=r.player_id JOIN participant_provenance v ON v.player_id=r.player_id JOIN v8_preferences f ON f.player_id=r.player_id WHERE i.audience=? AND v.classification=i.audience AND r.state='active' AND p.active=1 AND c.completed_at IS NOT NULL AND c.share=1 AND f.share_contributions=1"+boundary("i.creator_id",m)+boundary("p.id",m)+" ORDER BY c.completed_at DESC,c.item_id,c.player_id LIMIT 20",m.scope);
 const analytics=aggregate.contributors>=5?{suppressed:false,contributors:aggregate.contributors,attemptsFloor10:Math.floor(aggregate.attempts/10)*10,xpFloor100:Math.floor(aggregate.xp/100)*100,accuracyBand:Math.floor(aggregate.correct/Math.max(1,aggregate.attempts)*10)*10}:{suppressed:true,minimumContributors:5};
 return json({scope:m.scope,viewer:{role:"member",canShare:!!m.can_share},directory,items:items.map(x=>({id:x.id,kind:x.kind,title:x.title,description:x.description,target:x.target,state:x.state,createdAt:x.createdAt,closedAt:x.closedAt,revision:x.revision,joined:x.joined,completed:x.completed,own:{state:x.ownState===2?'completed':x.ownState===1?'joined':'none',revision:x.ownRevision,share:!!x.ownShare}})),nextCursor:rows.length>limit?JSON.stringify([last.createdAt,last.id]):null,feed,analytics,observedAt:Date.now(),qualification:m.open?'Open browser-session cohort only; historical team records excluded. Optional named contributions are shared only within this cohort.':'Approved active registry scope only; participant identity is self-declared; unknown legacy excluded.'});
}
async function createItem(db,p,m,b){
 if(m.role!=='operator')fail(403,'Operator required');
 if(Object.keys(b).sort().join(',')!=='description,kind,operationId,target,title'||!isOperationId(b.operationId)||!['goal','challenge','activity','announcement'].includes(b.kind)||!Number.isInteger(b.target)||b.target<0||b.target>250||(b.kind==='announcement'?b.target!==0:b.target<1))fail(400,'Invalid team item');
 const title=cleanText(b.title,120,true),description=cleanText(b.description,800),fingerprint=await hash(JSON.stringify([b.kind,title,description,b.target])),id=(await hash('v8-team-item:'+p.id+':'+b.operationId)).slice(0,32);
 const old=await first(db,'SELECT create_hash FROM v8_team_items WHERE id=? AND creator_id=? AND audience=?',id,p.id,m.scope);
 if(old){if(old.create_hash!==fingerprint)fail(409,'Operation identifier conflict');return json({id,replayed:true})}
 await reserveMutation(db,p.id);
 await q(db,"INSERT OR IGNORE INTO v8_team_items(id,audience,kind,title,description,target,creator_id,create_hash,created_at) SELECT ?,?,?,?,?,?,?,?,? WHERE EXISTS(SELECT 1 FROM v8_participant_registry r JOIN players p ON p.id=r.player_id JOIN participant_provenance v ON v.player_id=r.player_id WHERE r.player_id=? AND r.state='active' AND r.role='operator' AND p.active=1 AND v.classification=?)",id,m.scope,b.kind,title,description,b.target,p.id,fingerprint,Date.now(),p.id,m.scope).run();
 const row=await first(db,'SELECT create_hash FROM v8_team_items WHERE id=? AND creator_id=? AND audience=?',id,p.id,m.scope);
 if(!row||row.create_hash!==fingerprint)fail(409,'Team item changed');return json({id,replayed:false});
}
async function closeItem(db,p,m,id,b){
 if(m.role!=='operator')fail(403,'Operator required');
 if(Object.keys(b).sort().join(',')!=='expectedRevision,operationId'||!isOperationId(b.operationId)||!Number.isSafeInteger(b.expectedRevision)||b.expectedRevision<0)fail(400,'Invalid closure');
 const fingerprint=await hash(JSON.stringify(['close',id,b.expectedRevision]));
 const receipt=()=>first(db,'SELECT request_hash,applied_revision FROM v8_team_operations WHERE player_id=? AND operation_id=?',p.id,b.operationId);
 let prior=await receipt();if(prior){if(prior.request_hash!==fingerprint)fail(409,'Operation identifier conflict');return json({id,revision:prior.applied_revision,replayed:true})}
 await reserveMutation(db,p.id);const t=Date.now();
 await db.batch([
 q(db,"INSERT OR IGNORE INTO v8_team_operations(player_id,operation_id,item_id,request_hash,applied_revision,created_at) SELECT ?,?,i.id,?,i.revision+1,? FROM v8_team_items i WHERE i.id=? AND i.audience=? AND i.state='open' AND i.revision=? AND EXISTS(SELECT 1 FROM v8_participant_registry r JOIN players p ON p.id=r.player_id JOIN participant_provenance v ON v.player_id=r.player_id WHERE r.player_id=? AND r.state='active' AND r.role='operator' AND p.active=1 AND v.classification=?)",p.id,b.operationId,fingerprint,t,id,m.scope,b.expectedRevision,p.id,m.scope),
 q(db,"UPDATE v8_team_items SET state='closed',closed_at=?,revision=revision+1 WHERE id=? AND audience=? AND state='open' AND revision=? AND EXISTS(SELECT 1 FROM v8_team_operations o WHERE o.player_id=? AND o.operation_id=? AND o.request_hash=? AND o.item_id=v8_team_items.id AND o.applied_revision=v8_team_items.revision+1)",t,id,m.scope,b.expectedRevision,p.id,b.operationId,fingerprint)
 ]);
 prior=await receipt();if(!prior||prior.request_hash!==fingerprint)fail(409,'Team item unavailable or changed');return json({id,revision:prior.applied_revision,replayed:false});
}
async function participation(db,p,m,id,b){
 if(Object.keys(b).sort().join(',')!=='action,expectedRevision,operationId,share'||!isOperationId(b.operationId)||!['join','complete','visibility'].includes(b.action)||!Number.isSafeInteger(b.expectedRevision)||b.expectedRevision<0||typeof b.share!=='boolean'||(b.action==='join'&&b.share))fail(400,'Invalid participation update');
 const fingerprint=await hash(JSON.stringify([id,b.action,b.expectedRevision,b.share]));
 const receipt=()=>first(db,'SELECT request_hash,applied_revision FROM v8_team_operations WHERE player_id=? AND operation_id=?',p.id,b.operationId);
 const current=()=>first(db,'SELECT revision,completed_at,share FROM v8_team_participation WHERE item_id=? AND player_id=?',id,p.id);
 const dto=async prior=>{const c=await current();return json({id,appliedRevision:prior.applied_revision,own:{state:c?.completed_at!=null?'completed':c?'joined':'none',revision:c?.revision??0,share:!!c?.share}})};
 let prior=await receipt();if(prior){if(prior.request_hash!==fingerprint)fail(409,'Operation identifier conflict');return dto(prior)}
 if(b.share&&!m.can_share)fail(403,'Enable optional sharing first');
 await reserveMutation(db,p.id);const t=Date.now();
 // One atomic receipt+state transaction. Every path checks current registry scope.
 // Closing an activity stops new participation, but users may still hide a named completion.
 const condition=b.action==='join'?"c.player_id IS NULL AND i.state='open' AND ?=0":b.action==='complete'?"c.player_id IS NOT NULL AND c.completed_at IS NULL AND i.state='open' AND c.revision=?":"c.player_id IS NOT NULL AND c.completed_at IS NOT NULL AND c.revision=? AND (i.state='open' OR ?=0)";
 const args=[p.id,b.operationId,fingerprint,t,p.id,id,m.scope,b.expectedRevision,...(b.action==='visibility'?[Number(b.share)]:[]),p.id,m.scope,Number(b.share),p.id];
 const batch=[q(db,"INSERT OR IGNORE INTO v8_team_operations(player_id,operation_id,item_id,request_hash,applied_revision,created_at) SELECT ?,?,i.id,?,COALESCE(c.revision,0)+1,? FROM v8_team_items i LEFT JOIN v8_team_participation c ON c.item_id=i.id AND c.player_id=? WHERE i.id=? AND i.audience=? AND i.kind<>'announcement' AND "+condition+" AND EXISTS("+eligible+") AND (?=0 OR EXISTS(SELECT 1 FROM v8_preferences f WHERE f.player_id=? AND f.share_contributions=1))",...args)];
 if(b.action==='join')batch.push(q(db,"INSERT OR IGNORE INTO v8_team_participation(item_id,player_id,joined_at) SELECT item_id,player_id,? FROM v8_team_operations WHERE player_id=? AND operation_id=? AND request_hash=? AND item_id=? AND applied_revision=1",t,p.id,b.operationId,fingerprint,id));
 else batch.push(q(db,"UPDATE v8_team_participation SET "+(b.action==='complete'?'completed_at=?,':'')+"share=?,revision=revision+1 WHERE item_id=? AND player_id=? AND revision=? AND EXISTS(SELECT 1 FROM v8_team_operations o WHERE o.player_id=? AND o.operation_id=? AND o.item_id=v8_team_participation.item_id AND o.request_hash=? AND o.applied_revision=v8_team_participation.revision+1)",...(b.action==='complete'?[t]:[]),Number(b.share),id,p.id,b.expectedRevision,p.id,b.operationId,fingerprint));
 await db.batch(batch);prior=await receipt();if(!prior||prior.request_hash!==fingerprint)fail(409,'Participation unavailable or changed');return dto(prior);
}
export async function v8Team(request,env,marker=null){
 const url=new URL(request.url),path=url.pathname,match=path.match(/^\/api\/v8\/team\/items\/([a-f0-9]{32})\/(close|participation)$/);
 if(path!=='/api/v8/team'&&path!=='/api/v8/team/items'&&!match)return null;
 try{
  if(request.method!==(path==='/api/v8/team'?'GET':'POST'))fail(405,'Method not allowed');
  if(request.method==='POST'&&request.headers.get('Origin')!==url.origin)fail(403,'Origin rejected');
  if(!cookie(request))fail(401,'Sign in required');const db=env.DB;await verifyDatabase(db);const p=await auth(request,db),m=await membership(db,p);
  if(marker){m.marker=marker;m.open=Boolean(await first(db,'SELECT 1 FROM v8_participant_registry WHERE player_id=? AND evidence_ref=?',p.id,marker));}
  if(path==='/api/v8/team')return await overview(db,p,m,url);
  // Administrative authority never derives from a participant cookie or role.
  // Former private mutation implementations remain unexposed pending a verified
  // ChatGPT administrative connection. No public admin endpoint is introduced.
  if(path==='/api/v8/team/items'||match?.[2]==='close')fail(403,'Independent administrative authorization required');
  if(m.marker&&!await first(db,'SELECT 1 FROM v8_team_items i WHERE i.id=? AND i.audience=?'+boundary('i.creator_id',m),match[1],m.scope))fail(404,'Team item unavailable');
  const b=await body(request);
  return await participation(db,p,m,match[1],b);
 }catch(e){if(e instanceof HttpError)return httpErrorResponse(e);return json({error:'Service temporarily unavailable'},503)}
}
