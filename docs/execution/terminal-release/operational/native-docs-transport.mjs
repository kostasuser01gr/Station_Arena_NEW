// Exact connector interface; no tokens in source or browser. The caller must
// supply the authenticated Google Drive/Docs connector methods.
const check=(x,m)=>{if(!x)throw Error(m)};
const line=x=>typeof x==='string'&&x.length>0&&x.length<=32768&&!x.includes('\n');
export function makeNativeDocsTransport({documentId,tabId,getDocument,getFileMetadata,batchUpdateDocument}){
 check(documentId&&tabId&&[getDocument,getFileMetadata,batchUpdateDocument].every(f=>typeof f==='function'),'native Docs transport missing');
 async function readDocument(target,signal){
  check(target?.documentId===documentId&&target.tabId===tabId,'foreign Docs target');
  signal?.throwIfAborted();
  const [a,b]=await Promise.all([getDocument({document_id:documentId},signal),getFileMetadata({fileId:documentId},signal)]);
  signal?.throwIfAborted();
  const d=a?.result,m=b?.result;
  check(d?.documentId===documentId&&typeof d.revisionId==='string'&&m?.id===documentId&&m.mime_type==='application/vnd.google-apps.document'&&m.shared===false&&m.permissions?.length===1&&m.permissions[0].role==='owner','Docs ownership or document identity unverified');
  const tabs=(d.tabs??[]).filter(t=>(t.tabId??t.tabProperties?.tabId)===tabId);
  check(tabs.length===1,'native Docs tab missing or duplicated');
  const body=tabs[0].body??tabs[0].documentTab?.body;
  check(Array.isArray(body?.content),'native Docs body unavailable');
  const paragraphs=body.content.flatMap(p=>p.paragraph&&p.paragraph.elements.every(e=>typeof e.textRun?.content==='string')?[p.paragraph.elements.map(e=>e.textRun.content).join('').replace(/\n$/,'')]:[]);
  return {documentId,tabId,revisionId:d.revisionId,ownerOnly:true,paragraphs};
 }
 async function conditionalReplace(q,signal){
  check(q?.documentId===documentId&&q.tabId===tabId&&typeof q.requiredRevisionId==='string'&&line(q.oldLine)&&line(q.newLine)&&q.oldLine!==q.newLine,'invalid revision-controlled replacement');
  const current=await readDocument(q,signal);if(current.revisionId!==q.requiredRevisionId)return {conflict:true};
  check(current.paragraphs.filter(p=>p===q.oldLine).length===1&&current.paragraphs.filter(p=>p.includes(q.oldLine)).length===1&&!current.paragraphs.includes(q.newLine),'replacement not uniquely scoped');
  signal?.throwIfAborted();
  const r=await batchUpdateDocument({document_id:documentId,write_control:{requiredRevisionId:q.requiredRevisionId},requests:[{replaceAllText:{containsText:{text:q.oldLine,matchCase:true},replaceText:q.newLine,tabsCriteria:{tabIds:[tabId]}}}]},signal);
  const replacements=r?.result?.replies?.[0]?.replaceAllText?.occurrencesChanged;
  check(replacements===1,'native Docs replacement not verified');
  const after=await readDocument(q,signal);check(after.revisionId!==q.requiredRevisionId&&after.paragraphs.filter(p=>p===q.newLine).length===1&&!after.paragraphs.includes(q.oldLine),'native Docs readback mismatch');
  return {replacements:1,revisionId:after.revisionId};
 }
 return Object.freeze({readDocument,conditionalReplace});
}
