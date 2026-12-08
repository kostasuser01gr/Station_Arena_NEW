import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync,readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {ROOT,REPO,validateCandidate,validatePolicy,isBehavioral} from '../docs/execution/constitution.mjs';
const get=name=>JSON.parse(readFileSync(resolve(ROOT,'docs/execution',name+'.json'),'utf8'));
const digest='a'.repeat(64), source='c'.repeat(40);
const pathExists=p=>existsSync(resolve(ROOT,p));
function fixture(){
 const policy=get('CONSTITUTION_POLICY'),catalog=get('INVARIANT_CATALOG'),regressions=get('REGRESSION_CATALOG');
 const ref='candidate/constructor-test-only',descriptors=new Map();
 const evidence=policy.mandatory_checks.map((c,r)=>{
  const inv=catalog.invariants.find(g=>g.verification.includes(c.id)), req=policy.requirements.find(g=>g.invariants.includes(inv.id));
  const run_id=r+100,job_id=r+200;
  descriptors.set(run_id,{run:{id:run_id,path:c.workflow,event:'push',head_branch:ref,head_sha:source,conclusion:'success',repository:{full_name:REPO},head_repository:{full_name:REPO}},jobs:[{id:job_id,name:c.job,head_sha:source,conclusion:'success',steps:[{name:c.step,status:'completed',conclusion:'success'}]}]});
  return {check_id:c.id,requirement_id:req.id,invariant_id:inv.id,source_commit:source,source_digest:digest,test_id:c.test_path,environment:c.environment,classification:'VERIFIED_HOSTED_CI',authorization_boundary:'candidate_synthetic_only',result:'PASS',threshold:'named_gitHub_step_success',run_id,job_id,reference:'https://github.com/'+REPO+'/actions/runs/'+run_id+'/job/'+job_id,timestamp:'2026-01-01T00:00:00Z',limitation:'Deterministic mock receipts, never release evidence'};
 });
 const record={scope:'isolated_candidate',ref,behavioral_source_digest:digest,release:{status:'NO_GO',production_authorized:false,main_merge_authorized:false},outstanding:[{id:'PRODUCTION_AUTHORIZATION',status:'NOT_AUTHORIZED'},{id:'SUCCESSOR_PROVIDER_ACCEPTANCE',status:'NOT_EXECUTED'}],dimensions:{implementation:'PREPARED',test_execution:'VERIFIED_HOSTED_CI',test_adequacy:'QUALIFIED_BOUNDED',source_compatibility:'BEHAVIORAL_DIGEST_MATCHED',provider_verification:'NOT_EXECUTED',production_verification:'NOT_AUTHORIZED',authorization:'CANDIDATE_ONLY',residual_risk:'DISCLOSED',release_admission:'NO_GO'},hosted_evidence:evidence};
 return {record,policy,catalog,regressions,digest,pathExists,descriptors};
}
function run(f){return validateCandidate(f.record,f);}
test('receipt metadata never substitutes for provider readback or release authorization',()=>{
 const f=fixture();
 assert.equal(run(f).hosted,'ATTESTED_BY_GITHUB_API'); // this synthetic adapter only exercises the gate
 delete f.descriptors;
 assert.equal(run(f).hosted,'METADATA_ONLY_NOT_PROVIDER_ATTESTED');
 assert.equal(run(f).release_admission,'NO_GO');
});
const negatives=[
 ['missing mandatory evidence',f=>f.record.hosted_evidence.pop(),/missing mandatory/],
 ['stale source digest',f=>f.record.hosted_evidence[0].source_digest='b'.repeat(64),/stale source/],
 ['wrong environment',f=>f.record.hosted_evidence[0].environment='production',/wrong evidence environment/],
 ['skipped despite green overall workflow',f=>f.descriptors.get(100).jobs[0].steps[0].conclusion='skipped',/failed\/skipped\/missing/],
 ['wrong named step despite green job',f=>f.descriptors.get(100).jobs[0].steps[0].name='Unrelated test',/failed\/skipped\/missing/],
 ['wrong executed SHA despite plausible metadata',f=>f.descriptors.get(100).run.head_sha='e'.repeat(40),/unverified GitHub execution/],
 ['foreign repository run',f=>f.descriptors.get(100).run.head_repository.full_name='unrelated/project',/unverified GitHub execution/],
 ['aggregate claim and unprepared implementation disagree',f=>f.record.dimensions.implementation='PENDING',/contradictory candidate status/],
 ['historical regression silently removed',f=>f.regressions.regressions.pop(),/missing mandatory regression/],
 ['mandatory production authorization silently waived',f=>f.record.outstanding.shift(),/prerequisites missing or waived/],
 ['unsupported production launch',f=>f.record.release.status='GO',/unsupported production admission/],
 ['irrelevant evidence in a valid environment',f=>f.record.hosted_evidence[0].requirement_id='REQ-IDENTITY',/not relevant/]
];
for(const [name,mutate,error] of negatives)test('negative: '+name,()=>{const f=fixture();mutate(f);assert.throws(()=>run(f),error);});
test('compatibility invalidates executable evidence, not prose-only updates',()=>{
 for(const path of ['worker/index.mjs','src/App.tsx','migrations/0012_v8_individual_challenges.sql','public/sw.js','tests/settings-forced-colors.e2e.mjs','.github/workflows/ci.yml','docs/execution/CONSTITUTION_POLICY.json','docs/SOURCE_MANIFEST.json'])assert.equal(isBehavioral(path),true,path);
 for(const path of ['docs/execution/VALIDATION_REPORT.json','docs/execution/CONSTITUTION_CANDIDATE.json','docs/Release-notes.md'])assert.equal(isBehavioral(path),false,path);
 const f=fixture();f.digest='d'.repeat(64);assert.throws(()=>run(f),/stale source digest/);
});
test('all invariant requirements, checks and regression assets exist',()=>{
 const {policy,catalog,regressions}=fixture();
 assert.equal(validatePolicy(policy,catalog,regressions,pathExists).inv.size,19);
});
