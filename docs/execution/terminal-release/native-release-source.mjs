import {execFileSync} from 'node:child_process';
import {existsSync, readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {ROOT, sourceDigest} from '../constitution.mjs';

// Native release accepted 2026-12-11. The former controller journal is
// historical evidence, not the admission record for the native release.
// CI verifies source parity only; live evidence remains in the private ledger.
const release=Object.freeze({
 source:'56d829661fa538cbbf15848d24667910ee3de735',
 tag:'station-arena-2026-12-11',
 behaviorDigest:'6808fa13f128d506b80764208b190f0c1b93058e682064b891cc1cc7c5847a42'
});
const journalPath='docs/execution/terminal-release/JOURNAL.json';
const check=(condition,message)=>{if(!condition)throw Error(message);};
export function verifyNativeReleaseSource({cwd=ROOT}={}){
 const git=args=>execFileSync('git',args,{cwd,stdio:['ignore','pipe','pipe'],maxBuffer:24_000_000});
 check(git(['rev-parse','refs/tags/'+release.tag+'^{commit}']).toString().trim()===release.source,'native release tag moved');
 git(['merge-base','--is-ancestor',release.source,'HEAD']);
 check(sourceDigest(cwd,release.source)===release.behaviorDigest,'native release reference digest differs');
 check(sourceDigest(cwd)===release.behaviorDigest,'current behavioral bytes differ from native accepted release; renew evidence');
 for(const path of ['.arena-live/start.json','.arena-live/receipt.json']){
  check(!existsSync(resolve(cwd,path)),'legacy live handoff unexpectedly armed: '+path);
 }
 const archived=git(['show',release.source+':'+journalPath]);
 check(readFileSync(resolve(cwd,journalPath)).equals(archived),'historical release journal changed');
 const legacy=JSON.parse(archived.toString('utf8'));
 check(sourceDigest(cwd,legacy.source)===legacy.behaviorDigest,'historical journal source digest differs');
 return {result:'PASS',scope:'NATIVE_RELEASE_SOURCE_PARITY_ONLY',source:release.source,tag:release.tag,behaviorDigest:release.behaviorDigest,legacyJournal:'PRESERVED_HISTORICAL',providerVerification:'NOT_EXECUTED_IN_CI',releaseAdmission:'NOT_EVALUATED_IN_CI'};
}
if(process.argv[1]&&pathToFileURL(resolve(process.argv[1])).href===import.meta.url){
 console.log(JSON.stringify(verifyNativeReleaseSource()));
}
