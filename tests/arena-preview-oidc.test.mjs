import test from 'node:test';
import assert from 'node:assert/strict';
import {generateKeyPairSync, sign} from 'node:crypto';
import {ISSUER,previewRunVerifier} from '../deployment/arena-preview-oidc.mjs';

const key = generateKeyPairSync('rsa',{modulusLength:2048});
const other = generateKeyPairSync('rsa',{modulusLength:2048});
const jwk = { ...key.publicKey.export({format:'jwk'}), kid:'trusted', alg:'RS256', use:'sig' };
const now = 2200000000;
const repo = 'test-owner/test-repo', ref = 'refs/heads/validation';
const p = {repository:repo, repositoryId:'7', ownerId:'8', runId:'9', runAttempt:'1',
 sha:'a'.repeat(40), workflowSha:'b'.repeat(40), workflowRef:repo+'/.github/workflows/test.yml@'+ref,
 ref, audience:'station-arena-preview:example', subject:'repo:'+repo+':ref:'+ref, endsAt:now+60};
const initial = {
 iss:ISSUER, aud:p.audience, sub:p.subject, repository:repo, repository_id:'7',repository_owner_id:'8',
 run_id:'9',run_attempt:'1', sha:p.sha, workflow_sha:p.workflowSha,workflow_ref:p.workflowRef,ref,
 runner_environment:'github-hosted', event_name:'workflow_dispatch',
 iat:now-5,nbf:now-5,exp:now+120,jti:'synthetic-jti-001'
};
const enc = x=>Buffer.from(JSON.stringify(x)).toString('base64url');
function token(overrides={},header={},signWith=key.privateKey) {
 const input=enc({alg:'RS256',kid:'trusted',typ:'JWT',...header})+'.'+enc({...initial,...overrides});
 return input+'.'+sign('sha256',Buffer.from(input),signWith).toString('base64url');
}
function fixture() {
 const seen=new Set(), accesses=[];
 let time=now;
 const verify=previewRunVerifier(p,{
  now:()=>time,
  fetchKeys:async (url,options)=>{
   assert.equal(url,ISSUER+'/.well-known/jwks');assert.equal(options.redirect,'error');
   accesses.push('fetch');
   return Response.json({keys:[jwk]});
  },
  takeOnce:async (scope,expiry)=>{
   accesses.push('consume');assert.equal(expiry,p.endsAt);
   const id=JSON.stringify(scope);if(seen.has(id))return false;
   seen.add(id);return true;
  },
 });
 return {verify,accesses,advance:t=>{time=t;}};
}
test('allows one signed exact-run exchange and clamps expiration to admission window',async()=>{
 const {verify,accesses}=fixture();
 const results=await Promise.allSettled([verify(token()),verify(token())]);
 assert.equal(results.filter(x=>x.status==='fulfilled').length,1);
 assert.deepEqual(results.find(x=>x.status==='fulfilled').value,{runId:'9',runAttempt:'1',expiresAt:p.endsAt});
 assert.equal(accesses.filter(x=>x==='fetch').length,1);
});
test('rejects invalid claims before JWKS or replay store access',async()=>{
 const {verify,accesses}=fixture();
 for(const patch of [
  {exp:now},{nbf:now+1},{iat:now+1},{exp:now+700},{aud:[p.audience]},{aud:'another'},
  {iss:'https://example.test'},{sub:'wrong'},{repository:'another/repo'},{repository_id:'71'},
  {repository_owner_id:'81'},{ref:'refs/pull/5/merge'},{sha:'c'.repeat(40)},
  {workflow_sha:'c'.repeat(40)},{workflow_ref:'wrong'},{run_id:'91'},{run_attempt:'2'},
  {event_name:'pull_request_target'},{head_ref:'malicious'},{base_ref:'main'},
  {job_workflow_ref:'wrong'},{runner_environment:'self-hosted'},{jti:null}
 ]) await assert.rejects(verify(token(patch)),/authorization denied/);
 for(const h of [{alg:'none'},{alg:'HS256'},{jku:'https://example.test'},{crit:[]}])
  await assert.rejects(verify(token({},h)),/authorization denied/);
 await assert.rejects(verify(null),/authorization denied/);
 assert.deepEqual(accesses,[]);
});
test('rejects bad signatures and unknown keys without mutating replay store or refetching',async()=>{
 const {verify,accesses}=fixture();
 await assert.rejects(verify(token({},{},other.privateKey)),/authorization denied/);
 await assert.rejects(verify(token({},{kid:'unknown'})),/authorization denied/);
 assert.deepEqual(accesses,['fetch']);
 await verify(token());
 assert.deepEqual(accesses,['fetch','consume']);
});
test('fails closed outside the admission window or without an atomic store adapter',async()=>{
 const {verify,advance,accesses}=fixture();advance(p.endsAt);
 await assert.rejects(verify(token()),/authorization denied/);
 assert.deepEqual(accesses,[]);
 assert.throws(()=>previewRunVerifier(p),/authorization denied/);
});
