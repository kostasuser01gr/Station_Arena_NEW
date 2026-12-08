import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {readFileSync,existsSync} from 'node:fs';
import {dirname,resolve} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';

const ownDir=dirname(fileURLToPath(import.meta.url));
export const ROOT=resolve(ownDir,'../..');
export const REPO='kostasuser01gr/Station_Arena_NEW';
const SHA=/^[a-f0-9]{40}$/, DIGEST=/^[a-f0-9]{64}$/, safeId=/^[A-Z][A-Z0-9-]+$/;
const requiredDims=['implementation','test_execution','test_adequacy','source_compatibility','provider_verification','production_verification','authorization','residual_risk','release_admission'];
const enc={encoding:'utf8',maxBuffer:24_000_000};
const git=(cwd,args,options={})=>execFileSync('git',args,{cwd,stdio:['ignore','pipe','pipe'],...options});
const check=(condition,message)=>{if(!condition)throw Error(message);};
const noUnsafePath=p=>typeof p==='string'&&/^[a-zA-Z0-9_.\/-]+$/.test(p)&&!p.startsWith('/')&&!p.split('/').includes('..');
function checkedJSON(cwd,p){return JSON.parse(readFileSync(resolve(cwd,p),'utf8'));}

// Policy-relevant bytes are explicit. New application, test and integration files
// are included automatically; a post-verification report is not an app input.
export function isBehavioral(p){
 return /^(src|worker|migrations|public|tests|integration|deployment|scripts)\//.test(p)
 || /^\.github\/workflows\/(ci|workerd|deployment-preflight|execution-ledger)\.yml$/.test(p)
 || /^docs\/execution\/(verify\.mjs|constitution\.mjs|CONSTITUTION_POLICY\.json|INVARIANT_CATALOG\.json|REGRESSION_CATALOG\.json)$/.test(p)
 || /^(docs\/SOURCE_MANIFEST\.json|package\.json|pnpm-lock\.yaml|index\.html|tsconfig\.json|vite\.config\.ts|cloudflare.*\.config\.ts)$/.test(p);
}
export function sourceDigest(cwd=ROOT,ref){
 if(ref)check(SHA.test(ref),'invalid immutable source reference');
 const paths=git(cwd,ref?['ls-tree','-r','--name-only','-z',ref]:['ls-files','--cached','--others','--exclude-standard','-z'],enc).split('\0');
 const tracked=[...new Set(paths.filter(p=>isBehavioral(p)&&(ref||existsSync(resolve(cwd,p)))))].sort();
 check(tracked.length>30,'source inventory is incomplete');
 const parts=tracked.map(p=>{
  const bytes=ref?git(cwd,['show',ref+':'+p]):readFileSync(resolve(cwd,p));
  return p+'\0'+createHash('sha256').update(bytes).digest('hex')+'\n';
 });
 return createHash('sha256').update(parts.join('')).digest('hex');
}
function index(items,label,key='id'){
 check(Array.isArray(items)&&items.length>0,'empty '+label);
 const m=new Map();
 for(const row of items){check(row&&typeof row[key]==='string'&&!m.has(row[key]),'duplicate/invalid '+label+' '+row?.[key]);m.set(row[key],row);}
 return m;
}
export function validatePolicy(policy,catalog,regressions,pathExists){
 const reqs=index(policy.requirements,'requirements'), inv=index(catalog.invariants,'invariants'), tests=index(policy.mandatory_checks,'checks'), reps=index(regressions.regressions,'regressions');
 check(policy.repository===REPO&&policy.constraints?.maximum_additional_eur===0&&policy.constraints?.paid_services===false&&policy.constraints?.main_merge===false&&policy.constraints?.production_mutation===false&&policy.constraints?.cloudflare_provisioning===false,'authorization/cost policy differs from owner scope');
 for(const [id,r] of reqs)check(safeId.test(id)&&Array.isArray(r.invariants)&&r.invariants.length>0&&r.invariants.every(x=>inv.has(x)),'unmapped requirement '+id);
 for(const [id,i] of inv){
  check(safeId.test(id),'invalid invariant '+id);
  for(const k of ['preconditions','valid_states','permitted_transitions','prohibited_transitions','postconditions','failure','recovery','liveness','limitations'])check(typeof i[k]==='string'&&i[k].trim().length>0,'missing behavioral clause '+k+' for '+id);
  check(i.verification?.length>0&&i.verification.every(c=>tests.has(c)),'unmapped verification '+id);
  check([...reqs.values()].some(r=>r.invariants.includes(id)),'orphan invariant '+id);
 }
 check(Array.isArray(policy.required_regressions)&&policy.required_regressions.length>0&&policy.required_regressions.every(id=>reps.has(id)),'missing mandatory regression');
 for(const [id,r] of reps){
  check(inv.has(r.invariant)&&tests.has(r.check),'unmapped regression '+id);
  check(noUnsafePath(r.test_path)&&pathExists(r.test_path),'missing regression asset '+id);
  for(const k of ['root_cause','negative_control','positive_assertion','environment','limitation'])check(typeof r[k]==='string'&&r[k].trim(),'missing regression evidence contract '+id);
 }
 for(const [id,c] of tests){
  check(safeId.test(id)&&c.environment==='github_hosted_synthetic'&&c.event==='push','unsupported check environment '+id);
  check(/^\.github\/workflows\/[a-z\-]+\.yml$/.test(c.workflow)&&pathExists(c.workflow),'missing workflow '+id);
  check(typeof c.job==='string'&&c.job.trim()&&typeof c.step==='string'&&c.step.trim()&&noUnsafePath(c.test_path)&&pathExists(c.test_path),'incomplete test discovery '+id);
 }
 return {reqs,inv,tests,reps};
}
export function validateCandidate(record,{policy,catalog,regressions,digest,pathExists,descriptors=null}){
 const {reqs,inv,tests}=validatePolicy(policy,catalog,regressions,pathExists);
 check(record.scope==='isolated_candidate'&&record.ref?.startsWith('candidate/'),'outside authorized candidate scope');
 check(DIGEST.test(record.behavioral_source_digest)&&record.behavioral_source_digest===digest,'stale source digest');
 check(record.release?.status==='NO_GO'&&record.release?.production_authorized===false&&record.release?.main_merge_authorized===false,'unsupported production admission');
 check(record.outstanding?.length>0&&record.outstanding.some(x=>x.id==='PRODUCTION_AUTHORIZATION'&&x.status==='NOT_AUTHORIZED')&&record.outstanding.some(x=>x.id==='SUCCESSOR_PROVIDER_ACCEPTANCE'&&x.status==='NOT_EXECUTED'),'mandatory release prerequisites missing or waived');
 check(record.dimensions&&requiredDims.every(d=>typeof record.dimensions[d]==='string'&&record.dimensions[d].length>0),'mixed/missing status dimensions');
 check(record.dimensions.provider_verification==='NOT_EXECUTED'&&record.dimensions.production_verification==='NOT_AUTHORIZED'&&record.dimensions.release_admission==='NO_GO','unsupported production or provider claim');
 const evidence=record.hosted_evidence??[];
 check(Array.isArray(evidence),'invalid evidence list');
 const ids=new Set();
 for(const e of evidence){
  check(!ids.has(e.check_id)&&tests.has(e.check_id),'unknown/duplicated check '+e.check_id);ids.add(e.check_id);
  const c=tests.get(e.check_id);
  check(reqs.get(e.requirement_id)?.invariants.includes(e.invariant_id)&&inv.get(e.invariant_id)?.verification.includes(e.check_id),'evidence not relevant to requirement '+e.check_id);
  check(e.source_digest===digest&&SHA.test(e.source_commit),'stale source for '+e.check_id);
  check(e.test_id===c.test_path&&e.environment===c.environment&&e.classification==='VERIFIED_HOSTED_CI'&&e.authorization_boundary==='candidate_synthetic_only','wrong evidence environment/type '+e.check_id);
  check(e.result==='PASS'&&e.threshold==='named_gitHub_step_success'&&Number.isSafeInteger(e.run_id)&&e.run_id>0&&Number.isSafeInteger(e.job_id)&&e.job_id>0,'failed/skipped or malformed required evidence '+e.check_id);
  check(e.reference==='https://github.com/'+REPO+'/actions/runs/'+e.run_id+'/job/'+e.job_id&&Number.isFinite(Date.parse(e.timestamp))&&typeof e.limitation==='string'&&e.limitation.trim(),'invalid evidence reference '+e.check_id);
 }
 const complete=record.dimensions.test_execution==='VERIFIED_HOSTED_CI';
 if(complete){
  check(evidence.length===tests.size,'missing mandatory hosted execution evidence');
  check(record.dimensions.implementation==='PREPARED'&&record.dimensions.source_compatibility==='BEHAVIORAL_DIGEST_MATCHED'&&record.dimensions.test_adequacy==='QUALIFIED_BOUNDED','contradictory candidate status');
 }
 else check(record.dimensions.test_execution==='PENDING'&&evidence.length===0,'contradictory or unsupported incomplete evidence status');
 if(descriptors){
  check(complete,'hosted claim is not complete');
  for(const e of evidence){
   const c=tests.get(e.check_id), d=descriptors.get(e.run_id);
   check(d?.run?.head_sha===e.source_commit&&d.run.id===e.run_id&&d.run.path?.split('@')[0]===c.workflow&&d.run.event==='push'&&d.run.head_branch===record.ref&&d.run.conclusion==='success'&&d.run.repository?.full_name===REPO&&d.run.head_repository?.full_name===REPO,'unverified GitHub execution '+e.check_id);
   const j=d.jobs?.find(x=>x.id===e.job_id);
   const step=j?.steps?.find(x=>x.name===c.step);
   check(j?.name===c.job&&j.conclusion==='success'&&j.head_sha===e.source_commit&&step?.status==='completed'&&step.conclusion==='success','mandatory GitHub step failed/skipped/missing '+e.check_id);
  }
 }
 return {result:'PASS',hosted:descriptors?'ATTESTED_BY_GITHUB_API':complete?'METADATA_ONLY_NOT_PROVIDER_ATTESTED':'PENDING',checks:tests.size,release_admission:'NO_GO'};
}
async function actions(path){
 const r=await fetch('https://api.github.com/repos/'+REPO+'/actions/'+path,{headers:{Accept:'application/vnd.github+json','X-GitHub-Api-Version':'2022-11-28',...(process.env.GITHUB_TOKEN?{Authorization:'Bearer '+process.env.GITHUB_TOKEN}:{})},redirect:'error',signal:AbortSignal.timeout(12000)});
 check(r.ok,'GitHub independent API unavailable '+r.status); return r.json();
}
export async function verifyConstitution({cwd=ROOT,hosted=false}={}){
 const policy=checkedJSON(cwd,'docs/execution/CONSTITUTION_POLICY.json');
 const catalog=checkedJSON(cwd,'docs/execution/INVARIANT_CATALOG.json');
 const regressions=checkedJSON(cwd,'docs/execution/REGRESSION_CATALOG.json');
 const record=checkedJSON(cwd,'docs/execution/CONSTITUTION_CANDIDATE.json');
 const digest=sourceDigest(cwd);
 const pathExists=p=>noUnsafePath(p)&&existsSync(resolve(cwd,p));
 const state=checkedJSON(cwd,'docs/execution/PROJECT_STATE.json').constitutional_candidate;
 check(state?.record==='docs/execution/CONSTITUTION_CANDIDATE.json'&&state.ref===record.ref&&state.release_admission===record.release?.status,'canonical project state disagrees');
 const local=validateCandidate(record,{policy,catalog,regressions,digest,pathExists});
 if(!hosted)return local;
 const ids=[...new Set(record.hosted_evidence.map(x=>x.run_id))];
 const refs=[...new Set(record.hosted_evidence.map(x=>x.source_commit))];
 for(const ref of refs)check(sourceDigest(cwd,ref)===digest,'attested source tree is not compatible');
 const verified=new Map(await Promise.all(ids.map(async id=>[id,{run:await actions('runs/'+id),jobs:(await actions('runs/'+id+'/jobs?per_page=100')).jobs}])));
 return validateCandidate(record,{policy,catalog,regressions,digest,pathExists,descriptors:verified});
}
if(process.argv[1]&&pathToFileURL(resolve(process.argv[1])).href===import.meta.url){
 if(process.argv[2]==='--print-source-digest')console.log(sourceDigest(ROOT,process.argv[3]));
 else console.log(JSON.stringify(await verifyConstitution({hosted:process.argv.includes('--verify-hosted')})));
}
