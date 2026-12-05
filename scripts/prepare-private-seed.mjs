// Offline only. Produces a disabled content seed; never deploys or activates billing.
import {readFileSync,writeFileSync} from 'node:fs';
const [source,dest]=process.argv.slice(2);
if(!source||!dest)throw new Error('Usage: node scripts/prepare-private-seed.mjs BANK_JSON OUTPUT_SQL');
const data=JSON.parse(readFileSync(source,'utf8'));if(!Array.isArray(data)||!data.length)throw Error('Empty bank');
const literal=s=>"'"+String(s).replaceAll("'","''")+"'";
function validAnswer(q){const kind=q.prompt?.kind??'single',ids=q.options.map(o=>o.id);if(kind==='single')return typeof q.answer==='string'&&ids.includes(q.answer);if(!['multiple','sequence'].includes(kind)||!Array.isArray(q.answer)||new Set(q.answer).size!==q.answer.length||q.answer.some(id=>!ids.includes(id)))return false;return kind==='multiple'?q.answer.length>=2&&q.answer.length<ids.length:q.answer.length===ids.length;}
const seen=new Set(), sql=[];for(const q of data){if(!/^om-[0-9]+$/.test(q.id)||seen.has(q.id)||!Number.isInteger(q.difficulty)||q.difficulty<1||q.difficulty>3||!Array.isArray(q.options)||q.options.length<2||new Set(q.options.map(o=>o.id)).size!==q.options.length||!validAnswer(q)||!q.prompt?.el||!q.explanation?.el||!q.source)throw Error('Invalid candidate: '+q.id);seen.add(q.id);sql.push(`INSERT INTO questions(id,category,difficulty,prompt,options,answer,explanation,source,enabled) VALUES(${[q.id,q.category].map(literal).join(',')},${q.difficulty},${[JSON.stringify(q.prompt),JSON.stringify(q.options),Array.isArray(q.answer)?JSON.stringify(q.answer):q.answer,JSON.stringify(q.explanation),q.source].map(literal).join(',')},0);`)}
writeFileSync(dest,sql.join('\n')+'\n',{mode:0o600,flag:'wx'});console.log(`${sql.length} disabled candidate rows written`);
