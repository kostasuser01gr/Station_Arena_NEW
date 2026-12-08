import test from 'node:test';
import assert from 'node:assert/strict';
import {makeNativeDocsTransport} from './native-docs-transport.mjs';
function fixture(){
 let value='SA synthetic intent',rev='1',shared=false,writes=0;
 const read=async()=>({result:{documentId:'doc',revisionId:rev,tabs:[{tabId:'t.0',body:{content:[{paragraph:{elements:[{textRun:{content:value+'\n'}}]}}]}}]}});
 const metadata=async()=>({result:{id:'doc',mime_type:'application/vnd.google-apps.document',shared,permissions:[{role:'owner'}]}});
 const write=async q=>{assert.equal(q.write_control.requiredRevisionId,rev);assert.deepEqual(q.requests[0].replaceAllText.tabsCriteria,{tabIds:['t.0']});assert.equal(q.requests[0].replaceAllText.containsText.text,value);value=q.requests[0].replaceAllText.replaceText;rev=String(+rev+1);writes++;return {result:{replies:[{replaceAllText:{occurrencesChanged:1}}]}}};
 const transport=makeNativeDocsTransport({documentId:'doc',tabId:'t.0',getDocument:read,getFileMetadata:metadata,batchUpdateDocument:write});
 return {transport,share:()=>{shared=true},writes:()=>writes};
}
test('native Docs normalized tab and exact revision replacement with independent readback',async()=>{
 const x=fixture(),t={documentId:'doc',tabId:'t.0'},r=await x.transport.readDocument(t);
 assert.deepEqual(r.paragraphs,['SA synthetic intent']);
 const q={...t,requiredRevisionId:r.revisionId,oldLine:r.paragraphs[0],newLine:'SA synthetic verified'};
 assert.equal((await x.transport.conditionalReplace(q)).replacements,1);
 assert.deepEqual(await x.transport.conditionalReplace(q),{conflict:true});assert.equal(x.writes(),1);
});
test('shared, foreign target or non-unique record fails before write',async()=>{
 const x=fixture(),t={documentId:'doc',tabId:'t.0'};await assert.rejects(x.transport.readDocument({...t,tabId:'other'}),/foreign/);
 await assert.rejects(x.transport.conditionalReplace({...t,requiredRevisionId:'1',oldLine:'SA',newLine:'bad'}),/uniquely/);
 x.share();await assert.rejects(x.transport.readDocument(t),/ownership/);assert.equal(x.writes(),0);
});
