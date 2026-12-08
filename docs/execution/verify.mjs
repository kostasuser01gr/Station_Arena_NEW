import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {verifyConstitution} from './constitution.mjs';
const names=["PROJECT_STATE","REQUIREMENTS_MATRIX","EXECUTION_LEDGER","ACCEPTANCE_GATES","DEPENDENCY_GRAPH","BLOCKER_REGISTRY","VALIDATION_REPORT","DEPLOYMENT_STATUS","COST_CONSTRAINTS","NEXT_EXECUTION"];
const r=Object.fromEntries(names.map(n=>[n,JSON.parse(readFileSync(new URL(n+'.json',import.meta.url),'utf8'))]));
const tasks=r.REQUIREMENTS_MATRIX.requirements;
const states=['PENDING','RUNNING','FAILED','REPAIRING','BLOCKED','VERIFIED'];
const map=new Map(tasks.map(t=>[t.id,t]));
assert.equal(map.size,tasks.length,'Duplicate requirement ID');
const counts=Object.fromEntries(states.map(s=>[s,tasks.filter(t=>t.state===s).length]));
assert.deepEqual(counts,r.PROJECT_STATE.counts);
for(const t of tasks){assert.ok(states.includes(t.state));assert.equal(t.mandatory,true);for(const d of t.depends_on)assert.ok(map.has(d),'Unknown dependency');if(t.state==='VERIFIED'){assert.ok(t.evidence.length);for(const d of t.depends_on)assert.equal(map.get(d).state,'VERIFIED','Unverified prerequisite')}}
const visiting=new Set(),done=new Set();
function visit(id){assert.ok(!visiting.has(id),'Dependency cycle');if(done.has(id))return;visiting.add(id);for(const d of map.get(id).depends_on)visit(d);visiting.delete(id);done.add(id)}
for(const t of tasks)visit(t.id);
for(const [list,kind] of [[r.ACCEPTANCE_GATES.gates,'state'],[r.EXECUTION_LEDGER.tasks,'state'],[r.DEPENDENCY_GRAPH.nodes,'depends_on']]){assert.equal(list.length,tasks.length);assert.equal(new Set(list.map(x=>x.id)).size,tasks.length);for(const t of list)assert.deepEqual(t[kind],map.get(t.id)[kind])}
assert.deepEqual(r.BLOCKER_REGISTRY.blockers.map(b=>b.id).sort(),tasks.filter(t=>t.state==='BLOCKED').map(t=>t.id).sort());
assert.deepEqual(r.NEXT_EXECUTION.next_eligible_tasks.slice().sort(),tasks.filter(t=>t.state==='PENDING'&&t.depends_on.every(d=>map.get(d).state==='VERIFIED')).map(t=>t.id).sort());
assert.equal(r.COST_CONSTRAINTS.maximum_additional_eur,0);assert.equal(r.COST_CONSTRAINTS.allow_billing_activation,false);assert.equal(r.COST_CONSTRAINTS.allow_paid_runners,false);assert.equal(r.COST_CONSTRAINTS.allow_paid_overages,false);
if(r.PROJECT_STATE.production_ready||r.PROJECT_STATE.verdict==='PRODUCTION_GO'){assert.ok(tasks.every(t=>t.state==='VERIFIED'));assert.equal(r.DEPLOYMENT_STATUS.state,'DEPLOYED_AND_VERIFIED');assert.ok(r.DEPLOYMENT_STATUS.url);assert.ok(r.DEPLOYMENT_STATUS.live_concurrency>=25);assert.equal(r.COST_CONSTRAINTS.independent_subscription_verified,true);assert.equal(r.COST_CONSTRAINTS.account_usage_verified,true)}
const constitution=await verifyConstitution({hosted:process.argv.includes('--verify-hosted')});
console.log(JSON.stringify({result:'PASS',records:names.length,requirements:tasks.length,historicalScope:'legacy ledger consistency only',counts,constitution}));
