import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readCloudflareInventory} from './provider-inventory.mjs';
const a='a'.repeat(32),v='00000000-0000-0000-0000-000000000001',d='00000000-0000-0000-0000-000000000002';
function fixture({drift=false,badPage=false,badVersion=false}={}){
 let hits=[],root='/accounts/'+a, paged={
  '/workers/workers':Array.from({length:5},(_,i)=>({id:String(i),name:'script-'+i,deployed_on:'confirmed'})),
  '/d1/database':[{uuid:'d1'}],'/workers/durable_objects/namespaces':[{id:'do'}],'/workers/domains':[]};
 let workerScans=0;
 const request=async x=>{
  assert.equal(x.method,'GET');assert.ok(x.path.startsWith(root));let p=x.path.slice(root.length);
  hits.push([p,x.query?.page??null]);
  if(p in paged){
   let rows=paged[p];const {page,per_page}=x.query;
   if(p==='/workers/workers'&&page===1)++workerScans;
   if(drift&&p==='/workers/workers'&&workerScans>1)rows=rows.slice(1);
   let result=rows.slice((page-1)*per_page,page*per_page);
   if(badPage&&p==='/workers/workers'&&page===2)result=[rows[0],...result.slice(1)];
   return {success:true,result,result_info:{page,per_page,count:result.length,total_count:rows.length}};
  }
  if(p.endsWith('/deployments'))return {success:true,result:{deployments:[{id:d,versions:[{version_id:v,percentage:100}]}]}};
  assert.ok(p.endsWith('/versions/'+v));
  return {success:true,result:{id:badVersion?d:v,resources:{bindings:[{name:'DB',type:'d1',id:'d1'}]}}};
 };
 return {run:()=>readCloudflareInventory({accountId:a,pageSize:2,request}),hits};
}
test('walks actual Cloudflare pagination envelope and reads every active version without writes',async()=>{
 const p=fixture(),t=await p.run();assert.equal(t.completeBindings,true);assert.equal(t.workers.length,5);
 assert.equal(t.active.length,5);assert.equal(t.active[4].versions[0].bindings[0].id,'d1');
 assert.deepEqual(p.hits.filter(([k])=>k==='/workers/workers').map(x=>x[1]),[1,2,3,1,2,3]);
});
test('refuses duplicate IDs, changed second observation and wrong active version readback',async()=>{
 for(const bad of [{badPage:true},{badVersion:true},{drift:true}])await assert.rejects(fixture(bad).run());
});
