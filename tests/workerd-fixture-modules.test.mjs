import assert from 'node:assert/strict';
import {mkdirSync,mkdtempSync,readFileSync,rmSync,symlinkSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,relative} from 'node:path';
import test from 'node:test';
import {workerFixtureModules} from '../integration/workerd-fixture-modules.mjs';

test('Workerd fixtures keep the entry first and discover new Worker modules deterministically',()=>{
 const root=mkdtempSync(join(tmpdir(),'station-arena-registry-'));
 try{
  for(const path of ['integration','worker','worker/nested','worker/.internal'])mkdirSync(join(root,path));
  for(const path of ['integration/entry.mjs','worker/z.mjs','worker/nested/new-feature.mjs','worker/a.mjs','worker/notes.txt','worker/.internal/excluded.mjs'])
   writeFileSync(join(root,path),path);
  symlinkSync(join(root,'integration','entry.mjs'),join(root,'worker','alias.mjs'));
  const opts=workerFixtureModules('integration/entry.mjs',{root});
  assert.equal(opts.modulesRoot,root);
  assert.deepEqual(opts.modules.map(m=>relative(root,m.path)),['integration/entry.mjs','worker/a.mjs','worker/nested/new-feature.mjs','worker/z.mjs']);
  assert.ok(opts.modules.every(m=>m.type==='ESModule'&&m.contents===relative(root,m.path)));
  assert.throws(()=>workerFixtureModules('worker/a.mjs',{root}),/separate fixture entry/);
 }finally{rmSync(root,{recursive:true,force:true});}
});

test('all nine multiplayer and enrollment Workerd scenarios use the shared registry',()=>{
 const scenarios=['core-v8-19x25','core-v8-enrollment-contract','core-v8-enrollment-hardening','core-v81-first-entry','core-v82-open','realtime-production','v8-resource-envelope','v8-runtime','v8-self-declared-runtime'];
 for(const scenario of scenarios){
  const source=readFileSync(new URL('../integration/'+scenario+'.mjs',import.meta.url),'utf8');
  assert.match(source,/from '\.\/workerd-fixture-modules\.mjs'/,scenario);
  assert.match(source,/\.\.\.workerFixtureModules\(/,scenario);
  assert.doesNotMatch(source,/\bmodules\s*:/,scenario);
 }
});
