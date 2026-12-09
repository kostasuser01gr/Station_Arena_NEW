const number=x=>typeof x==='number'&&Number.isFinite(x)&&x>=0;
export const NO_CIRCULAR_PREREQUISITES=Object.freeze({
 capability:'provider access/schema/units/namespace filters, collection and quota procedure',
 authorization:'independent exact execution and one-shot transaction claim',
 provisioning:'only authorized isolation with a bounded lifetime',
 runtime:'safe live validation and observations',
 collection:'close ingress and capture final isolated usage before deletion where available',
 finalAcceptance:'actual transaction-scoped metrics and verified cleanup'
});
function admitsR23(e,budget){
 const basis=e?.r23QuotaAdmission;
 if(basis?.method!=='R23_PROJECT_ATTRIBUTABLE_ZERO_COST_20261206'||
  basis.planEvidence!=='HISTORICAL_SAME_ACCOUNT_WORKERS_FREE'||
  basis.residualSharedFreeQuotaAvailabilityRiskAccepted!==true||basis.billingActivation!==false)return false;
 const u=basis.observed;
 const fits=(observed,cap,limit)=>number(observed)&&number(cap)&&cap>0&&observed+cap<=limit;
 // Under R23 an empty DO series is unknown. The cap still has to fit the
 // documented Free maximum, and shared quota exhaustion can fail the run.
 const fitsDo=(observed,cap,limit)=>observed===null?number(cap)&&cap>0&&cap<=limit:fits(observed,cap,limit);
 return fits(u?.workerUpper,budget?.workerRequests,100_000)&&
  fits(u?.d1RowsRead,budget?.d1RowsRead,5_000_000)&&
  fits(u?.d1RowsWritten,budget?.d1RowsWritten,100_000)&&
  Number.isSafeInteger(u?.d1Databases)&&fits(u.d1Databases,1,10)&&
  fitsDo(u?.doRequests,budget?.doRequests,100_000)&&
  fitsDo(u?.doGbSeconds,budget?.doGbSeconds,13_000);
}
export function assessCapability(e,budget){
 const missing=[];
 if(e?.provider!=='cloudflare_graphql'||e.namespaceFilterVerified!==true||e.authenticationVerified!==true)missing.push('ANALYTICS_SCOPE');
 if(e?.requestDataset!=='durableObjectsInvocationsAdaptiveGroups'||e?.durationDataset!=='durableObjectsPeriodicGroups'||e?.durationUnit!=='GB*s')missing.push('DATASETS_OR_UNITS');
 // Historical samples establish read capability. The collection plan limits
 // how long the live run can wait, while final acceptance validates its receipt.
 if(e?.samplingQualified!==true||e?.boundedCollectionPlan!==true)missing.push('COLLECTION_PROCEDURE');
 if(e?.quotaHeadroomVerified!==true&&!admitsR23(e,budget))missing.push('BOUNDED_QUOTA');
 return {pass:missing.length===0,missing,actualTransactionMeasurements:'NOT_REQUIRED_AT_CAPABILITY_PHASE'};
}
export function assessTransactionTelemetry(e,expected){
 const missing=[];
 if(!expected||e?.transaction!==expected.transaction||e?.namespaceId!==expected.namespaceId||e?.versionId!==expected.versionId||e?.provider!=='cloudflare_graphql')missing.push('EXACT_PROVIDER_SCOPE');
 if(!e||!Number.isSafeInteger(e.startedAt)||!Number.isSafeInteger(e.ingressClosedAt)||!Number.isSafeInteger(e.receiptAt)||!Number.isSafeInteger(e.deletedAt)||e.startedAt>=e.ingressClosedAt||e.ingressClosedAt>e.receiptAt||e.receiptAt>e.deletedAt)missing.push('OBSERVATION_ORDER');
 if(e?.requests?.status!=='OBSERVED'||e?.requests?.unit!=='raw_provider_requests'||!number(e?.requests?.value))missing.push('DO_REQUESTS_NOT_AVAILABLE');
 if(e?.duration?.status!=='OBSERVED'||e?.duration?.unit!=='GB*s'||!number(e?.duration?.value))missing.push('DO_DURATION_NOT_AVAILABLE');
 if(e?.cleanupVerified!==true)missing.push('CLEANUP_NOT_VERIFIED');
 return {pass:missing.length===0,missing,billingEquivalence:'NOT_ASSERTED'};
}
