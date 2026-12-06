import {useEffect,useRef,useState} from 'react';
import {useApp} from '../app/AppContext';
import {Button} from '../components/Ui';
import {api,ApiError,type ProfileData} from '../services/api';
export function LegacyLinkSettings(){
 const {state,dispatch}=useApp(),el=state.locale==='el';
 const [count,setCount]=useState<number|null>(null),[code,setCode]=useState(''),[confirmed,setConfirmed]=useState(false),[busy,setBusy]=useState(false),[message,setMessage]=useState(''),[eligible,setEligible]=useState(false);
 const pending=useRef<{code:string;confirm:true;operationId:string}|null>(null);
 const tr=(a:string,b:string)=>el?a:b;
 useEffect(()=>{let active=true;api<{linkedCount:number}>('v8/legacy').then(r=>{if(active){setEligible(true);setCount(r.linkedCount)}}).catch(()=>{});return()=>{active=false}},[state.profile?.id]);
 async function link(e:React.FormEvent){
  e.preventDefault();if(busy||!confirmed||!/^[a-f0-9]{64}$/.test(code.trim()))return;
  if(!navigator.onLine){setMessage(tr('Εκτός σύνδεσης — δεν καταχωρήθηκε σύνδεση.','Offline — no link recorded.'));return}
  if(!pending.current)pending.current={code:code.trim(),confirm:true,operationId:crypto.randomUUID()};
  setBusy(true);setMessage('');
  try{const r=await api<{linkedCount:number}>('v8/legacy/link',pending.current);pending.current=null;setCode('');setConfirmed(false);setCount(r.linkedCount);setMessage(tr('Το παλαιό ιστορικό συνδέθηκε.','Legacy history linked.'));dispatch({type:'HYDRATE',data:await api<ProfileData>('me')})}
  catch(e){if(e instanceof ApiError&&[400,403,409].includes(e.status))pending.current=null;setMessage(tr('Η σύνδεση δεν επιβεβαιώθηκε. Βεβαιώσου ότι όλες οι παλαιές συσκευές έχουν αποσυνδεθεί και οι δραστηριότητες έχουν ολοκληρωθεί.','Link not confirmed. Ensure older devices are signed out and active activities are finished.'))}
  finally{setBusy(false)}
 }
 async function revoke(){if(busy)return;setBusy(true);try{await api('v8/sessions/revoke-other',{});setMessage(tr('Οι άλλες συνεδρίες ανακλήθηκαν.','Other sessions revoked.'))}catch{setMessage(tr('Η ανάκληση δεν επιβεβαιώθηκε.','Revocation not confirmed.'))}finally{setBusy(false)}}
 return <section className="settings-card v8-preferences"><h2>{tr('Συσκευές και ιστορικό','Devices and history')}</h2><Button variant="secondary" disabled={busy} onClick={()=>void revoke()}>{tr('Αποσύνδεση άλλων συσκευών','Sign out other devices')}</Button>{eligible&&<details className="recovery-panel"><summary>{tr('Σύνδεση επιβεβαιωμένου παλαιού ιστορικού','Link verified legacy history')} ({count??0})</summary><p>{tr('Στο παλαιό προφίλ δημιούργησε κωδικό ανάκτησης, ολοκλήρωσε ενεργές δραστηριότητες και αποσύνδεσε όλες τις συσκευές. Έπειτα συνδέσου στο εγκεκριμένο προφίλ και εισήγαγε τον κωδικό. Η προέλευση των παλαιών εγγραφών δεν αλλάζει.','From the older profile, issue a recovery code, finish active activities and sign out all devices. Then sign in to the approved profile and enter the code. Historical provenance does not change.')}</p><form onSubmit={link}><label>{tr('Ιδιωτικός κωδικός παλαιού προφίλ','Private legacy recovery code')}<input type="password" autoComplete="off" spellCheck={false} value={code} maxLength={64} disabled={busy||!!pending.current} onChange={e=>{setCode(e.target.value);pending.current=null}}/></label><label className="v8-check"><input type="checkbox" checked={confirmed} disabled={busy||!!pending.current} onChange={e=>setConfirmed(e.target.checked)}/>{tr('Επιβεβαιώνω ότι ελέγχω και τα δύο προφίλ και θέλω να συνδέσω το παλαιό ιστορικό.','I confirm I control both profiles and want to link the older history.')}</label><Button type="submit" disabled={busy||!confirmed||!/^[a-f0-9]{64}$/.test(code.trim())}>{tr('Σύνδεση ιστορικού','Link history')}</Button>{pending.current&&!busy&&<Button variant="ghost" onClick={()=>{pending.current=null;setCode('');setConfirmed(false);setMessage(tr('Η σύνδεση δεν επιβεβαιώθηκε.','Link not confirmed.'))}}>{tr('Ακύρωση','Cancel')}</Button>}</form></details>}{message&&<p role="status">{message}</p>}</section>
}
