import {test} from 'node:test';
import assert from 'node:assert/strict';
import {makePrivateRegistry} from './private-registry.mjs';

const id='SA-V2-LIVE-TEST-REGISTRY';
function fake(){
 let revisionId='1', ownerOnly=true, line='SA-V2-LIFECYCLE '+id+' '+JSON.stringify({id,phase:'AUTHORIZED'});
 const documentId='existing-private-doc',tabId='existing-tab';let replacements=0;
 const r=makePrivateRegistry({documentId,tabId,readDocument:async()=>({documentId,tabId,ownerOnly,revisionId,paragraphs:[line]}),
  conditionalReplace:async q=>{
   assert.equal(q.documentId,documentId);assert.equal(q.tabId,tabId);
   if(q.requiredRevisionId!==revisionId||q.oldLine!==line)return {conflict:true};
   line=q.newLine;revisionId=String(Number(revisionId)+1);replacements++;return {replacements:1};
  }});
 return {r,losePrivacy:()=>{ownerOnly=false},duplicate:()=>{line=line+' stale';},count:()=>replacements};
}
test('real registry contract keeps a single revision-bound owner-only claim',async()=>{
 const x=fake();const a=await x.r.read(id);
 const res=await Promise.all([x.r.compareAndSet(id,a.revision,{...a,phase:'CLAIMED'}),x.r.compareAndSet(id,a.revision,{...a,phase:'CLAIMED'})]);
 assert.equal(res.filter(Boolean).length,1);assert.equal(x.count(),1);
 assert.equal((await x.r.read(id)).phase,'CLAIMED');
});
test('public/sharing drift and stale/other transaction cannot acquire registry authority',async()=>{
 const x=fake();await assert.rejects(x.r.read('SA-V2-LIVE-OTHER-REGISTRY'));
 x.losePrivacy();await assert.rejects(x.r.read(id),/visibility/);assert.equal(x.count(),0);
});
