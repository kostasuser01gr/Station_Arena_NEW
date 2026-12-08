import {hash} from '../policy.mjs';

const validId=/^SA-V2-LIVE-[A-Z0-9-]{10,48}$/;
const check=(x,m)=>{if(!x)throw Error(m)};
const mark=id=>'SA-V2-LIFECYCLE '+id+' ';

// One existing private native document; callers bind read/conditionalReplace
// to the same owner-only Drive file/tab. No second registry or new credentials.
export function makePrivateRegistry({documentId,tabId,readDocument,conditionalReplace}){
 check(documentId&&tabId&&typeof readDocument==='function'&&typeof conditionalReplace==='function','private transaction registry is not connected');
 const observe=async id=>{
  check(validId.test(id??''),'invalid transaction identity');
  const snapshot=await readDocument({documentId,tabId});
  check(snapshot?.documentId===documentId&&snapshot.tabId===tabId&&snapshot.ownerOnly===true&&
   typeof snapshot.revisionId==='string'&&Array.isArray(snapshot.paragraphs),'private registry visibility or target unverified');
  const rows=snapshot.paragraphs.filter(p=>typeof p==='string'&&p.startsWith(mark(id)));
  check(rows.length===1,'transaction missing or duplicated in private registry');
  const entry=JSON.parse(rows[0].slice(mark(id).length));
  check(entry?.id===id&&!Object.hasOwn(entry,'revision'),'invalid private transaction record');
  return {entry,revision:snapshot.revisionId,line:rows[0]};
 };
 return {
  async read(id){const o=await observe(id);return {...o.entry,revision:o.revision};},
  async compareAndSet(id,revision,next){
   const o=await observe(id);
   if(o.revision!==revision)return null;
   check(next?.id===id&&next.revision===revision,'cross-transaction registry update');
   const {revision:_ignored,...entry}=next;
   const serialized=mark(id)+JSON.stringify(entry);
   check(serialized.length<=32768&&!serialized.includes('\n'),'private registry record exceeded shape limit');
   const result=await conditionalReplace({documentId,tabId,requiredRevisionId:revision,oldLine:o.line,newLine:serialized});
   if(result?.conflict===true)return null;
   check(result?.replacements===1,'conditional private registry replacement unverified');
   const after=await observe(id);
   check(after.revision!==revision&&after.line===serialized&&hash(after.entry)===hash(entry),'private registry readback differs after conditional replace');
   return after.revision;
  }
 };
}
