import {execFileSync,spawnSync} from 'node:child_process';
import {existsSync, readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {ROOT, sourceDigest} from '../constitution.mjs';

// Native reliability release accepted 2026-12-12; prior releases remain historical. The former controller journal is
// historical evidence, not the admission record for the native release.
// CI verifies source parity only; live evidence remains in the private ledger.
const prior=Object.freeze({
 source:'56d829661fa538cbbf15848d24667910ee3de735',
 tag:'station-arena-2026-12-11',
 behaviorDigest:'6808fa13f128d506b80764208b190f0c1b93058e682064b891cc1cc7c5847a42'
});
const invitation=Object.freeze({source:'cf599f08ef4f494fee19416b51a4cbffd718b05f',tag:'station-arena-invitations-2026-12-11',behaviorDigest:'cc9c8c5a59c16afaf06bd3d717ae59ae042c60afb14f9352b72385a9148cc14e'});
const release=Object.freeze({source:'416fcf7b939f767c495f21b44755a73912982b03',tag:'station-arena-reliability-2026-12-12',behaviorDigest:'11c034a477c6b8bd5d755643728cd1ad1b89e333a2cf5d089eabb2b335398f3f'});
const journalPath='docs/execution/terminal-release/JOURNAL.json';
const check=(condition,message)=>{if(!condition)throw Error(message);};
export function verifyNativeReleaseSource({cwd=ROOT}={}){
 const git=args=>execFileSync('git',args,{cwd,stdio:['ignore','pipe','pipe'],maxBuffer:24_000_000});
 check(git(['rev-parse','refs/tags/'+prior.tag+'^{commit}']).toString().trim()===prior.source,'historical native release tag moved');
 check(sourceDigest(cwd,prior.source)===prior.behaviorDigest,'historical native release digest differs');
 check(git(['rev-parse','refs/tags/'+invitation.tag+'^{commit}']).toString().trim()===invitation.source,'historical invitation release tag moved');
 check(sourceDigest(cwd,invitation.source)===invitation.behaviorDigest,'historical invitation release digest differs');
 git(['merge-base','--is-ancestor',prior.source,invitation.source]);
 git(['merge-base','--is-ancestor',invitation.source,release.source]);
 const tagRef='refs/tags/'+release.tag;
 const tagLookup=spawnSync('git',['show-ref','--verify','--quiet',tagRef],{cwd});
 check(!tagLookup.error&&[0,1].includes(tagLookup.status),'release tag lookup failed');
 if(tagLookup.status===0)check(git(['rev-parse',tagRef+'^{commit}']).toString().trim()===release.source,'reliability tag points elsewhere');
 git(['merge-base','--is-ancestor',release.source,'HEAD']);
 check(sourceDigest(cwd,release.source)===release.behaviorDigest,'native release reference digest differs');
 check(sourceDigest(cwd)===release.behaviorDigest,'current behavioral bytes differ from native accepted release; renew evidence');
 for(const path of ['.arena-live/start.json','.arena-live/receipt.json']){
  check(!existsSync(resolve(cwd,path)),'legacy live handoff unexpectedly armed: '+path);
 }
 const archived=git(['show',prior.source+':'+journalPath]);
 check(readFileSync(resolve(cwd,journalPath)).equals(archived),'historical release journal changed');
 const legacy=JSON.parse(archived.toString('utf8'));
 check(sourceDigest(cwd,legacy.source)===legacy.behaviorDigest,'historical journal source digest differs');
 const invitationReceipt=JSON.parse(readFileSync(resolve(cwd,'docs/execution/terminal-release/INVITATIONS_20261211.json'),'utf8'));
 check(invitationReceipt.source===invitation.source&&invitationReceipt.behaviorDigest===invitation.behaviorDigest&&invitationReceipt.releaseTag===invitation.tag,'historical invitation receipt pin differs');
 const receipt=JSON.parse(readFileSync(resolve(cwd,'docs/execution/terminal-release/RELIABILITY_20261212.json'),'utf8'));
 check(receipt.source===release.source&&receipt.behaviorDigest===release.behaviorDigest&&receipt.releaseTag===release.tag,'release receipt pin differs');
 return {result:'PASS',scope:'NATIVE_RELEASE_SOURCE_PARITY_ONLY',source:release.source,tag:release.tag,tagState:tagLookup.status===0?'VERIFIED':'PENDING_LOCAL_TAG_CREATION',behaviorDigest:release.behaviorDigest,legacyJournal:'PRESERVED_HISTORICAL',providerVerification:'NOT_EXECUTED_IN_CI',releaseAdmission:'NOT_EVALUATED_IN_CI'};
}
if(process.argv[1]&&pathToFileURL(resolve(process.argv[1])).href===import.meta.url){
 console.log(JSON.stringify(verifyNativeReleaseSource()));
}
