import {evaluate} from './gate.mjs';
const number=x=>typeof x==='number'&&Number.isFinite(x)&&x>=0;
// Receipt construction does not grant authorization. Provider data is read
// independently by the operator; it is not produced by or taken from Chromium.
export function qualifyBrowser(browser,{fixture=false,provider}={}){
 const b=browser??{}, diagnostic=b.physical??{}, bind=b.binding??null;
 const missing={
  kind:'NOT_AVAILABLE',
  telemetry:{status:'NOT_AVAILABLE'}
 };
 const matched=bind&&provider&&typeof bind.transaction==='string'&&typeof bind.source==='string'&&typeof bind.stagingVersion==='string'&&
  provider.transaction===bind.transaction&&provider.source===bind.source&&provider.stagingVersion===bind.stagingVersion;
 const report=evaluate({
  clients:b.clients??[],samples:b.samples??[],disruptions:b.disruptions??[],
  latency:b.latency??[],logicalRecovery:b.logicalRecovery??[],
  window:{startMs:diagnostic.startMs,endMs:diagnostic.endMs},
  executionComplete:b.outcome==='PASS'||b.outcome==='LATENCY_FAILED',
  captureComplete:diagnostic.windowClosed===true&&diagnostic.strictPass===true&&diagnostic.saturated===false&&diagnostic.interruptedClientsOrEpisodes===0&&number(diagnostic.elapsedMs),
  provider:matched?provider:missing
 },{fixture});
 const latencyFailed=report.failures.includes('LATENCY_THRESHOLD');
 if((b.outcome==='PASS'&&latencyFailed)||(b.outcome==='LATENCY_FAILED'&&(!latencyFailed||b.meta?.postWindowReloadVerified!==true||b.requestBudget?.failed!==false||b.latency?.length!==25))){
  report.failures.push('OUTCOME_MISMATCH');report.pass=false;
 }
 return {...report,providerBindingMatched:!!matched,releaseAdmission:'NOT_EVALUATED'};
}

// Continuation is not acceptance. Missing provider evidence is allowed only
// before provider collection; only an explicit, independently recomputed
// latency-only failure can survive a completed browser scenario.
export function browserEvidenceMayContinue(browser,report,{beforeProvider=false}={}){
 const allowed=new Set(beforeProvider?['PROVIDER_SCOPE','TELEMETRY_NOT_AVAILABLE']:[]);
 if(browser?.outcome==='LATENCY_FAILED')allowed.add('LATENCY_THRESHOLD');
 return (browser?.outcome==='PASS'||browser?.outcome==='LATENCY_FAILED')&&report.failures.every(k=>allowed.has(k))&&
  (browser.outcome!=='LATENCY_FAILED'||report.failures.includes('LATENCY_THRESHOLD'));
}
