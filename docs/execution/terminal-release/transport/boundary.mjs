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
  executionComplete:b.outcome==='PASS',
  captureComplete:diagnostic.windowClosed===true&&diagnostic.strictPass===true&&diagnostic.saturated===false&&diagnostic.interruptedClientsOrEpisodes===0&&number(diagnostic.elapsedMs),
  provider:matched?provider:missing
 },{fixture});
 return {...report,providerBindingMatched:!!matched,releaseAdmission:'NOT_EVALUATED'};
}
