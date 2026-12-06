import {randomUUID,randomBytes} from 'node:crypto';
import {recognitionKeys} from '../worker/v8-registry.mjs';
import {makeRecognizer} from '../worker/v81-eligibility.mjs';
export async function syntheticEligibility({ids,key,scope='synthetic'}={}){
 const names=[...Array.from('ΑΒΓΔΕΖΘΙΚΛΜΝΞΟΠΡΣΤ',x=>'Δοκιμή '+x),'Synthetic Nineteen'];
 key??=randomBytes(32).toString('hex');
 const hmac=await makeRecognizer(key);
 const rows=names.map((label,i)=>({id:ids?.[i]??randomUUID(),label,keys:recognitionKeys(label)}));
 const config={schema:1,scope,key,members:await Promise.all(rows.map(async m=>({...m,keys:await Promise.all(m.keys.map(hmac))})))};
 return {raw:JSON.stringify(config),rows,config};
}
