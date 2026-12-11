import {auth,body,cookie,hash,HttpError,json,verifyDatabase,httpErrorResponse,reserveAuthenticatedMutation} from './index.mjs';
import {OPEN_MARKER} from './v82-open.mjs';
import {notifyManagedLobby} from './arena-lobby-events.mjs';

const root='/api/v8/arena-invitations';
const lobbyShape=/^[a-f0-9]{24}$/;
const inviteShape=/^[a-f0-9]{32}$/;
const profileShape=/^[A-Za-z0-9_-]{1,96}$/;
const q=(db,sql,...args)=>db.prepare(sql).bind(...args);
const one=(db,sql,...args)=>q(db,sql,...args).first();
const rows=async(db,sql,...args)=>(await q(db,sql,...args).all()).results??[];
const fail=(status,message)=>{throw new HttpError(status,message)};
const hours24=86400000;
const cohortJoins=`JOIN v8_participant_registry r ON r.player_id=p.id AND r.state='active'
 JOIN participant_provenance v ON v.player_id=p.id AND v.classification IN ('real','test')`;
const cohortWhere="p.active=1 AND v.classification=? AND (r.evidence_ref=?)=?";
const cohortArgs=m=>[m.scope,OPEN_MARKER,m.open];
const peerNameVisible="EXISTS(SELECT 1 FROM v8_preferences f WHERE f.player_id=p.id AND f.share_contributions=1)";
const sessionGuard="EXISTS(SELECT 1 FROM sessions s JOIN players a ON a.id=s.player_id AND a.active=1 WHERE s.id=? AND s.player_id=? AND s.expires>?)";
const waiting="NOT EXISTS(SELECT 1 FROM arena_matches am WHERE am.lobby_code=l.code AND am.state='playing')";
const socketMessage=JSON.stringify({version:1,kind:'arena-invitations-dirty'});
const stub=(env,id)=>env.ROOM_EVENTS.get(env.ROOM_EVENTS.idFromName('arena-inbox:'+id));
async function identity(db,id){
 return one(db,`SELECT v.classification scope,(r.evidence_ref=?) open FROM players p ${cohortJoins} WHERE p.id=? AND p.active=1`,OPEN_MARKER,id);
}
function notify(env,ids,ctx){
 if(!env.ROOM_EVENTS||!ids.length)return;
 const task=async()=>{for(let i=0;i<ids.length;i+=20)await Promise.allSettled(ids.slice(i,i+20).map(id=>stub(env,id).invalidateArenaInbox(id)))};
 if(ctx?.waitUntil)ctx.waitUntil(task());else return task();
}
async function ownerLobby(db,code,player){
 const l=await one(db,`SELECT l.code,l.ready_epoch epoch FROM arena_lobbies l WHERE l.code=? AND l.owner_id=? AND l.state='open' AND ${waiting}`,code,player);
 if(!l)fail(403,'Only the current host can invite to a waiting room');
 return l;
}
async function inbox(db,p,m,now){
 return rows(db,`SELECT i.id,i.lobby_code code,p.name inviter,i.created_at createdAt,i.expires_at expiresAt
 FROM arena_invitations i JOIN arena_lobbies l ON l.code=i.lobby_code AND l.state='open' AND l.ready_epoch=i.epoch
 JOIN players p ON p.id=i.inviter_id ${cohortJoins}
 WHERE i.recipient_id=? AND i.state='pending' AND i.expires_at>? AND ${cohortWhere}
 AND ${waiting} ORDER BY i.created_at DESC,i.id LIMIT 50`,p.id,now,...cohortArgs(m));
}
async function hostView(db,code,p,m,now){
 const l=await ownerLobby(db,code,p.id);
 const directory=await rows(db,`SELECT p.id,p.name displayName FROM players p ${cohortJoins}
 WHERE ${cohortWhere} AND p.id<>? AND ${peerNameVisible} ORDER BY p.name COLLATE NOCASE,p.id LIMIT 251`,...cohortArgs(m),p.id);
 const stats=await one(db,`SELECT count(*) sent,coalesce(sum(i.state='pending' AND NOT EXISTS(SELECT 1 FROM arena_lobby_members lm WHERE lm.lobby_code=i.lobby_code AND lm.player_id=i.recipient_id)),0) pending,
 coalesce(sum(i.state='accepted' OR EXISTS(SELECT 1 FROM arena_lobby_members lm WHERE lm.lobby_code=i.lobby_code AND lm.player_id=i.recipient_id)),0) joined,
 coalesce(sum(i.state='dismissed' AND NOT EXISTS(SELECT 1 FROM arena_lobby_members lm WHERE lm.lobby_code=i.lobby_code AND lm.player_id=i.recipient_id)),0) dismissed
 FROM arena_invitations i WHERE i.lobby_code=? AND i.epoch=? AND i.expires_at>?`,code,l.epoch,now);
 return {directory,stats,epoch:l.epoch};
}
export async function arenaInvitationsApi(request,env,ctx){
 const u=new URL(request.url),path=u.pathname;
 if(env?.SA_ARENA_MODEL!=='1'||!(path===root||path===root+'/events'||path.startsWith(root+'/')))return null;
 try{
  const db=env.DB;
  if(!cookie(request))fail(401,'Sign in required');
  if(request.method!=='GET'&&request.method!=='POST')fail(405,'Method not allowed');
  if(request.method==='POST'&&request.headers.get('Origin')!==u.origin)fail(403,'Origin rejected');
  await verifyDatabase(db);
  const p=await auth(request,db),session=await hash(cookie(request)),m=await identity(db,p.id),now=Date.now();
  if(!m)fail(403,'Eligible participant required');
  if(path===root+'/events'){
   if(request.method!=='GET'||request.headers.get('Origin')!==u.origin||request.headers.get('Upgrade')?.toLowerCase()!=='websocket')fail(403,'Origin rejected');
   if(!env.ROOM_EVENTS)fail(503,'Live invitations unavailable');
   return stub(env,p.id).fetch(request);
  }
  if(path===root&&request.method==='GET')return json({enabled:true,items:await inbox(db,p,m,now)});
  const host=path.match(/^\/api\/v8\/arena-invitations\/room\/([a-f0-9]{24})$/);
  if(host){
   const code=host[1],l=await ownerLobby(db,code,p.id);
   if(request.method==='GET')return json(await hostView(db,code,p,m,now));
   const b=await body(request);
   if(Object.keys(b).sort().join(',')!=='audience,epoch,recipients'||!['all','selected'].includes(b.audience)||!Number.isSafeInteger(b.epoch)||b.epoch!==l.epoch||!Array.isArray(b.recipients)||b.recipients.length>80||b.recipients.some(x=>typeof x!=='string'||!profileShape.test(x))||new Set(b.recipients).size!==b.recipients.length||(b.audience==='all'?b.recipients.length!==0:b.recipients.length===0))fail(400,'Invalid invitation selection');
   await reserveAuthenticatedMutation(db,p.id);
   const target=b.audience==='selected'?` AND ${peerNameVisible} AND p.id IN (${b.recipients.map(()=>'?').join(',')})`:'';
   const args=[...cohortArgs(m),p.id,...b.recipients];
   const count=await one(db,`SELECT count(*) n FROM players p ${cohortJoins} WHERE ${cohortWhere} AND p.id<>?${target}`,...args);
   if(b.audience==='selected'&&count.n!==b.recipients.length)fail(403,'One or more selected participants are unavailable');
   if(count.n>250)fail(409,'Too many recipients; select a smaller group');
   // The owner, epoch, authenticated session, waiting state and audience are
   // revalidated inside the atomic INSERT, not only in the preceding read.
   const inserted=await rows(db,`INSERT OR IGNORE INTO arena_invitations(id,lobby_code,epoch,inviter_id,recipient_id,created_at,expires_at)
    SELECT lower(hex(randomblob(16))),l.code,l.ready_epoch,l.owner_id,p.id,?,?
    FROM arena_lobbies l CROSS JOIN players p ${cohortJoins}
    WHERE l.code=? AND l.owner_id=? AND l.state='open' AND l.ready_epoch=? AND ${waiting}
    AND ${sessionGuard} AND ${cohortWhere} AND p.id<>?${target}
    AND NOT EXISTS(SELECT 1 FROM arena_invitations recent WHERE recent.inviter_id=l.owner_id AND recent.lobby_code<>l.code AND recent.created_at>?)
    RETURNING recipient_id`,now,now+hours24,code,p.id,l.epoch,session,p.id,now,...args,now-15000);
   // No repeated notification on an idempotent retry.
   if(inserted.length)await notify(env,inserted.map(x=>x.recipient_id),ctx);
   const view=await hostView(db,code,p,m,now);
   if(!inserted.length&&count.n&&!view.stats.sent)fail(429,'Invite recently sent for another room; retry shortly');
   return json({...view,newInvitations:inserted.length});
  }
  const action=path.match(/^\/api\/v8\/arena-invitations\/([a-f0-9]{32})\/(accept|dismiss)$/);
  if(action&&request.method==='POST'){
   const b=await body(request);if(Object.keys(b).length)fail(400,'Invalid invitation action');
   await reserveAuthenticatedMutation(db,p.id);
   const [_,id,op]=action;
   // Membership and receipt commit in a single transaction. A concurrent
   // dismissal, expired invitation or revoked session cannot create a join.
   const i=await one(db,'SELECT lobby_code code,inviter_id inviter FROM arena_invitations WHERE id=? AND recipient_id=?',id,p.id);
   if(!i)fail(404,'Invitation unavailable');
   const guard=`SELECT 1 FROM arena_invitations i
    JOIN arena_lobbies l ON l.code=i.lobby_code AND l.state='open' AND l.ready_epoch=i.epoch
    JOIN players p ON p.id=i.inviter_id ${cohortJoins}
    WHERE i.id=? AND i.recipient_id=? AND i.expires_at>? AND ${cohortWhere} AND ${waiting}
    AND ${sessionGuard}
    AND EXISTS(SELECT 1 FROM v8_participant_registry rr JOIN participant_provenance vv ON vv.player_id=rr.player_id
      WHERE rr.player_id=i.recipient_id AND rr.state='active' AND vv.classification=? AND (rr.evidence_ref=?)=?)`;
   const args=[id,p.id,now,...cohortArgs(m),session,p.id,now,...cohortArgs(m)];
   if(op==='accept'){
    const [insert,,receipt]=await db.batch([
     q(db,`INSERT OR IGNORE INTO arena_lobby_members(lobby_code,player_id)
       SELECT ?,? WHERE EXISTS(${guard} AND i.state IN ('pending','accepted'))`,i.code,p.id,...args),
     q(db,"UPDATE arena_lobbies SET revision=revision+1 WHERE code=? AND changes()=1",i.code),
     q(db,`UPDATE arena_invitations SET state='accepted' WHERE id=? AND recipient_id=? AND
       EXISTS(${guard} AND i.state IN ('pending','accepted')) AND
       EXISTS(SELECT 1 FROM arena_lobby_members lm WHERE lm.lobby_code=? AND lm.player_id=?) RETURNING state`,id,p.id,...args,i.code,p.id)
    ]);
    if(receipt.results?.[0]?.state!=='accepted')fail(404,'Invitation unavailable');
    if(insert.meta?.changes)await notifyManagedLobby(env,i.code,ctx);
   }else{
    const receipt=await rows(db,`UPDATE arena_invitations SET state='dismissed' WHERE id=? AND recipient_id=? AND
      EXISTS(${guard} AND i.state='pending') RETURNING state`,id,p.id,...args);
    if(receipt[0]?.state!=='dismissed')fail(404,'Invitation unavailable');
   }
   await notify(env,[...new Set([p.id,i.inviter])],ctx);
   return json(op==='accept'?{accepted:true,code:i.code}:{dismissed:true});
  }
  return json({error:'Not found'},404);
 }catch(e){return e instanceof HttpError?httpErrorResponse(e):json({error:'Invitations temporarily unavailable'},503)}
}

// Recipient-specific, read-only WebSocket channel on the existing DO class.
// Frames contain no invitation data, room codes, names or credentials.
export async function upgradeArenaInbox(object,request){
 try{
  const u=new URL(request.url),db=object.env.DB;
  if(object.env.SA_ARENA_MODEL!=='1'||u.pathname!==root+'/events'||request.method!=='GET'||request.headers.get('Origin')!==u.origin||request.headers.get('Upgrade')?.toLowerCase()!=='websocket')fail(403,'Origin rejected');
  await verifyDatabase(db);
  const p=await auth(request,db);if(!await identity(db,p.id))fail(403,'Eligible participant required');
  // Verify that this object is the exact recipient object, even on internal calls.
  if(object.ctx.id.toString()!==object.env.ROOM_EVENTS.idFromName('arena-inbox:'+p.id).toString())fail(403,'Recipient mismatch');
  const session=await hash(cookie(request));
  if(object.ctx.getWebSockets().filter(ws=>ws.readyState===1).length>=8)fail(429,'Too many inbox observers');
  const [client,server]=Object.values(new WebSocketPair());
  object.ctx.acceptWebSocket(server);
  server.serializeAttachment({invitePlayer:p.id,session,expires:p.sessionExpires});
  server.send(socketMessage);
  return new Response(null,{status:101,webSocket:client});
 }catch(e){return e instanceof HttpError?httpErrorResponse(e):json({error:'Live invitations unavailable'},503)}
}
export async function invalidateArenaInbox(object,id){
 if(object.env.SA_ARENA_MODEL!=='1'||!profileShape.test(id)||object.ctx.id.toString()!==object.env.ROOM_EVENTS.idFromName('arena-inbox:'+id).toString())return;
 const now=Date.now(),db=object.env.DB;
 for(const ws of object.ctx.getWebSockets()){
  try{
   const a=ws.deserializeAttachment();
   if(a?.invitePlayer!==id||a.expires<=now||!await one(db,`SELECT 1 WHERE ${sessionGuard}`,a.session,id,now)){ws.close(1008,'Session ended');continue;}
   if(ws.readyState===1)ws.send(socketMessage);
  }catch{try{ws.close(1011,'Reconnect')}catch{}}
 }
}
