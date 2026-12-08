import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {resolve,extname} from 'node:path';
import {uploadExactAssetBuckets} from './dot-assets.mjs';
import {frozenV2ServedAssets} from './provider-readback.mjs';
const a=x=>x.repeat(32);
const t={owner:'CHATGPT',mode:'PROVIDER',attempts:1,phase:'D1_BOUND',id:'SA-V2-LIVE-FIXTURE-ABC123',revision:'test-only',
 workerId:a('a'),production:{accountId:a('b'),workerId:a('c')},intent:{
 workerName:'station-arena-isolated-567abc',transactionTag:'sa-v2-live-fixture-abc123'},cleanupDeadline:99000,authorizedUntil:99000};
const target={name:t.intent.workerName,accountId:t.production.accountId,workerId:t.workerId};
test('upload binding rejects an unclaimed, wrong, or production worker before any connector call',async()=>{
 for(const bad of [{phase:'AUTHORIZED'},{owner:'DOT'},{workerId:t.production.workerId},{attempts:0}]){
  await assert.rejects(uploadExactAssetBuckets({transaction:{...t,...bad},target,files:Array(9).fill({}),expectedDigests:frozenV2ServedAssets,request:assert.fail,fetchAsset:assert.fail,readOwner:assert.fail,clock:()=>1}),/not the claimed/);
 }
});
test('both immutable sets go through the exact Cloudflare multipart contract; reject scope drift and unknown buckets',
 {skip:!process.env.SA_V2_VERIFIED_PACKAGE_DIR},async()=>{
 const type={'.html':'text/html','.js':'application/javascript','.css':'text/css','.png':'image/png','.webmanifest':'application/manifest+json'};
 const readOwner=async()=>({id:target.workerId,accountId:target.accountId,name:target.name,tag:t.intent.transactionTag,
  hostEnabled:false,previewsEnabled:false,otherIngressCount:0,claimRevision:t.revision});
 for(const role of ['managed','rollback']){
  const files=Object.keys(frozenV2ServedAssets).map(key=>key==='/'?'/index.html':key).map(path=>({path,mime:type[extname(path)],
   base64:readFileSync(resolve(process.env.SA_V2_VERIFIED_PACKAGE_DIR,role,'assets'+path)).toString('base64')}));
  let calls=0,uploaded=0;
  let charged=0;const opts={transaction:t,target,files,expectedDigests:frozenV2ServedAssets,readOwner,clock:()=>1,operationContext:{account:k=>{assert.equal(k,'cloudflareApi');charged++}},
   request:async ({method,path,body})=>{assert.equal(method,'POST');assert.equal(path,'/accounts/'+target.accountId+'/workers/scripts/'+target.name+'/assets-upload-session');
    assert.equal(Object.keys(body.manifest).length,9);const hashes=Object.values(body.manifest).map(x=>x.hash);return {success:true,result:{jwt:'aaa.bbb.ccc',buckets:[hashes.slice(0,5),hashes.slice(5)]}};},
   fetchAsset:async(url,init)=>{calls++;assert.equal(url,'https://api.cloudflare.com/client/v4/accounts/'+target.accountId+'/workers/assets/upload?base64=true');
    assert.equal(init.redirect,'manual');assert.equal(init.headers.Authorization,'Bearer aaa.bbb.ccc');uploaded+=[...init.body].length;
    return {status:calls===1?202:201,url,redirected:false,json:async()=>({success:true,result:calls===1?null:{jwt:'xyz.abc.def'}})};}};
  const verified=await uploadExactAssetBuckets(opts);assert.equal(calls,2);assert.equal(uploaded,9);assert.equal(verified.completionJwt,'xyz.abc.def');assert.equal(charged,3);
  await assert.rejects(uploadExactAssetBuckets({...opts,readOwner:async()=>({...await readOwner(),claimRevision:'other'}),request:assert.fail}),/ownership/);
  await assert.rejects(uploadExactAssetBuckets({...opts,request:async()=>({success:true,result:{jwt:'aaa.bbb.ccc',buckets:[['other-hash']]}}),fetchAsset:assert.fail}),/unknown asset/);
 }
});

test('provider asset upload fails before manifest dispatch without accounting context',async()=>{
 await assert.rejects(uploadExactAssetBuckets({transaction:t,target,files:Array(9).fill({}),expectedDigests:frozenV2ServedAssets,request:assert.fail,fetchAsset:assert.fail,readOwner:assert.fail,clock:()=>1}),/accounting required/);
});
