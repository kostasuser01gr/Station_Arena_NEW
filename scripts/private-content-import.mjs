// Trusted operator-side module only. Never import from worker/index.mjs or src/.
import {createHash} from 'node:crypto';
const digest=value=>createHash('sha256').update(value).digest('hex');
const validHash=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const identity='station-arena-new:ed77168a-1734-4671-9bb5-88efb5c18205';
const minted=new WeakSet();
function requireCondition(ok,reason){if(!ok)throw Error(reason)}
const normalized=x=>x.normalize('NFKC').trim().replace(/\s+/g,' ').toLowerCase();
function localized(x){return x&&typeof x.el==='string'&&typeof x.en==='string'&&x.el.trim()&&x.en.trim()&&x.el.length<=4096&&x.en.length<=4096}
function locator(x,max){
 const m=typeof x==='string'&&x.match(/^OM XML ¶(\d+)(?:-(\d+))?(?: \(embedded form image\)| \(image \d+, original rendered inspection\)| embedded Rental Terms PDF p\.\d+ §\d+ \(source snapshot\))?$/u);
 return !!m&&Number(m[1])>=1&&Number(m[2]??m[1])>=Number(m[1])&&Number(m[2]??m[1])<=max;
}
export function prepareContentVersion(bankText,indexText,pin){
 requireCondition(typeof bankText==='string'&&typeof indexText==='string'&&bankText.length<=1000000&&indexText.length<=1000000,'Invalid private content envelope');
 requireCondition(pin&&validHash(pin.bankSha256)&&validHash(pin.indexSha256)&&validHash(pin.sourceSha256)&&Number.isInteger(pin.count)&&pin.count>0&&pin.count<=196&&Number.isInteger(pin.sourceParagraphs)&&pin.sourceParagraphs>0,'Missing trusted content pins');
 requireCondition(digest(bankText)===pin.bankSha256&&digest(indexText)===pin.indexSha256,'Content hash mismatch');
 const bank=JSON.parse(bankText),index=JSON.parse(indexText);
 requireCondition(Array.isArray(bank)&&Array.isArray(index)&&bank.length===pin.count&&index.length===pin.count,'Unexpected content count');
 const sources=new Map();
 for(const x of index){
  requireCondition(x&&typeof x.question_id==='string'&&!sources.has(x.question_id)&&x.source_sha256===pin.sourceSha256&&locator(x.source,pin.sourceParagraphs),'Invalid knowledge reference');
  sources.set(x.question_id,x);
 }
 const ids=new Set(),el=new Set(),en=new Set(),rows=[];
 for(const q of bank){
  requireCondition(q&&typeof q.id==='string'&&/^om-\d+$/.test(q.id)&&!ids.has(q.id)&&q.enabled===0&&typeof q.category==='string'&&/^[a-z][a-z0-9-]{0,40}$/.test(q.category)&&Number.isInteger(q.difficulty)&&q.difficulty>=1&&q.difficulty<=3&&localized(q.prompt)&&localized(q.explanation),'Invalid candidate row');
  const k=sources.get(q.id);
  requireCondition(k&&k.source===q.source&&k.category===q.category&&locator(q.source,pin.sourceParagraphs),'Source-reference mismatch');
  const kind=q.prompt.kind??'single',options=q.options;
  requireCondition(['single','multiple','sequence'].includes(kind)&&Array.isArray(options)&&options.length>=2&&options.length<=8&&options.every(o=>o&&typeof o.id==='string'&&/^[A-Za-z0-9_-]{1,40}$/.test(o.id)&&localized(o.text)),'Invalid question format');
  const optionIds=options.map(o=>o.id);
  requireCondition(new Set(optionIds).size===options.length&&new Set(options.map(o=>normalized(o.text.el))).size===options.length&&new Set(options.map(o=>normalized(o.text.en))).size===options.length,'Duplicate option');
  const key=kind==='single'?[q.answer]:q.answer;
  requireCondition(Array.isArray(key)&&key.every(x=>optionIds.includes(x))&&new Set(key).size===key.length&&(kind==='single'?key.length===1:kind==='multiple'?key.length>=2&&key.length<options.length:key.length===options.length),'Invalid answer key');
  const e=normalized(q.prompt.el),n=normalized(q.prompt.en);
  requireCondition(!el.has(e)&&!en.has(n),'Duplicate normalized prompt');
  ids.add(q.id);el.add(e);en.add(n);
  rows.push(Object.freeze({id:q.id,category:q.category,difficulty:q.difficulty,prompt:JSON.stringify({el:q.prompt.el,en:q.prompt.en,...(kind==='single'?{}:{kind})}),options:JSON.stringify(options.map(o=>({id:o.id,text:{el:o.text.el,en:o.text.en}}))),answer:kind==='single'?q.answer:JSON.stringify(q.answer),explanation:JSON.stringify({el:q.explanation.el,en:q.explanation.en}),source:q.source}));
 }
 const plan=Object.freeze({version:digest(pin.bankSha256+':'+pin.indexSha256+':'+pin.sourceSha256),count:rows.length,rows:Object.freeze(rows)});
 minted.add(plan);return plan;
}
const fields=['category','difficulty','prompt','options','answer','explanation','source'];
const same=(a,b)=>fields.map(f=>a+'.'+f+'='+b+'.'+f).join(' AND ');
const expectedCTE='WITH expected AS (SELECT json_extract(value,\'$.id\') id,'+fields.map(f=>"json_extract(value,'$."+f+"') "+f).join(',')+' FROM json_each(?)) ';
async function checkDB(db,plan){
 requireCondition(minted.has(plan),'Unvalidated content version');
 const row=await db.prepare('SELECT deployment_id FROM sa_new_identity WHERE singleton=1').first();
 requireCondition(row?.deployment_id===identity,'Wrong database identity');
}
async function inspect(db,plan){
 const r=await db.prepare(expectedCTE+'SELECT COUNT(*) total, COALESCE(SUM(CASE WHEN '+same('q','e')+' THEN 1 ELSE 0 END),0) matching, COALESCE(SUM(CASE WHEN '+same('q','e')+' AND q.enabled=1 THEN 1 ELSE 0 END),0) enabled FROM expected e JOIN questions q ON q.id=e.id').bind(JSON.stringify(plan.rows)).first();
 return {total:Number(r.total),matching:Number(r.matching),enabled:Number(r.enabled)};
}
// Each chunk is atomic and disabled on insertion. Existing identical rows are preserved;
// mismatched IDs cause a CHECK violation and roll back the entire chunk. An interrupted
// staging operation is safe to retry; no partial candidate can become enabled by staging.
export async function stageContent(db,plan){
 await checkDB(db,plan);
 const before=await inspect(db,plan);
 requireCondition(before.total===before.matching,'Existing question ID conflict');
 const sql='INSERT INTO questions(id,'+fields.join(',')+',enabled) VALUES(?,?,?,?,?,?,?,?,0) ON CONFLICT(id) DO UPDATE SET enabled=CASE WHEN '+same('questions','excluded')+' THEN questions.enabled ELSE -1 END';
 for(let i=0;i<plan.rows.length;i+=20){
  await db.batch(plan.rows.slice(i,i+20).map(q=>db.prepare(sql).bind(q.id,...fields.map(f=>q[f]))));
 }
 const result=await inspect(db,plan);
 requireCondition(result.total===plan.count&&result.matching===plan.count,'Incomplete staged version');
 return {version:plan.version,count:plan.count,enabled:result.enabled,status:'STAGED'};
}
function approvalMatches(plan,approval){
 return approval&&approval.version===plan.version&&approval.operational===true&&approval.translation===true&&approval.assessment===true&&approval.sourceCompleteness===true&&approval.nameOnlyDistributionCleared===true&&Array.isArray(approval.approvedIds)&&approval.approvedIds.length===plan.count&&new Set(approval.approvedIds).size===plan.count&&plan.rows.every(q=>approval.approvedIds.includes(q.id));
}
async function setEnabled(db,plan,enabled){
 await checkDB(db,plan);
 // One guarded SQL statement: all expected immutable rows must match, or none change.
 const sql=expectedCTE+'UPDATE questions SET enabled=? WHERE id IN (SELECT id FROM expected) AND (SELECT COUNT(*) FROM expected e JOIN questions q ON q.id=e.id WHERE '+same('q','e')+')=?';
 await db.prepare(sql).bind(JSON.stringify(plan.rows),enabled,plan.count).run();
 const result=await inspect(db,plan);
 requireCondition(result.total===plan.count&&result.matching===plan.count&&result.enabled===(enabled?plan.count:0),'Version operation did not verify');
 return {version:plan.version,count:plan.count,enabled:result.enabled,status:enabled?'ACTIVATED':'DISABLED'};
}
// Approval is supplied separately by a trusted operator after independent human review.
// A field in an uploaded bank is never authority; this module exposes no public endpoint.
export async function activateContent(db,plan,approval){
 requireCondition(minted.has(plan)&&approvalMatches(plan,approval),'Exact reviewed version approval required');
 return setEnabled(db,plan,1);
}
// Non-destructive rollback: disable the exact version, retain questions and attempts.
export async function disableContent(db,plan){return setEnabled(db,plan,0)}
