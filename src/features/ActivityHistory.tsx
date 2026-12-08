import {useEffect,useRef,useState} from 'react';
import {api,ApiError} from '../services/api';
import {useApp} from '../app/AppContext';
import {Button,Progress} from '../components/Ui';
import type {RouteId} from '../domain/models';
type Item={key:string;kind:'practice'|'exam'|'multiplayer'|'collective_challenge'|'collaboration'|'individual_challenge';createdAt:number;expiresAt:number|null;state:'completed'|'interrupted'|'expired'|'active';progress:number;target:number;title:string|null;resumable:boolean;lobbyCode?:string};
type Page={items:Item[];nextCursor:string|null;observedAt:number};
export function ActivityHistory({go}:{go:(route:RouteId,roomId?:string)=>void}){
 const {state}=useApp(),el=state.locale==='el';
 const [page,setPage]=useState<Page|null>(null),[rows,setRows]=useState<Item[]>([]),[busy,setBusy]=useState(false),[error,setError]=useState(''),[target,setTarget]=useState(5);
 const op=useRef<{operationId:string;target:number}|null>(null);
 const tr=(a:string,b:string)=>el?a:b;
 async function load(cursor?:string){setBusy(true);setError('');try{const p=await api<Page>('v8/activity-history?limit=25'+(cursor?'&cursor='+encodeURIComponent(cursor):''));setPage(p);setRows(old=>cursor?[...old,...p.items.filter(x=>!old.some(y=>y.key===x.key))]:p.items)}catch{setError(tr('Το ιστορικό δεν είναι διαθέσιμο.','Activity history unavailable.'))}finally{setBusy(false)}}
 useEffect(()=>{let active=true;api<Page>('v8/activity-history?limit=25').then(p=>{if(active){setPage(p);setRows(p.items)}}).catch(()=>{if(active)setError(tr('Το ιστορικό δεν είναι διαθέσιμο.','Activity history unavailable.'))});return()=>{active=false}},[state.profile?.id]);
 async function start(){if(busy)return;if(!navigator.onLine){setError(tr('Εκτός σύνδεσης — δεν δημιουργήθηκε πρόκληση.','Offline — challenge not created.'));return}op.current??={operationId:crypto.randomUUID(),target};setBusy(true);try{await api('v8/individual-challenge/start',op.current);op.current=null;await load()}catch(e){if(e instanceof ApiError&&[400,403,409].includes(e.status))op.current=null;setError(tr('Δεν επιβεβαιώθηκε νέα πρόκληση. Ενημέρωσε το ιστορικό ή επανάλαβε.','Challenge not confirmed. Refresh history or retry.'))}finally{setBusy(false)}}
 const labels={practice:tr('Εξάσκηση','Practice'),exam:tr('Εξέταση','Exam'),multiplayer:tr('Αρένα','Multiplayer'),collective_challenge:tr('Συλλογική πρόκληση','Collective challenge'),collaboration:tr('Συνεργασία','Collaboration'),individual_challenge:tr('Ατομική πρόκληση','Individual challenge')};
 const statuses={completed:tr('Ολοκληρωμένη','Completed'),interrupted:tr('Διακοπείσα','Interrupted'),expired:tr('Έληξε','Expired'),active:tr('Ενεργή','Active')};
 const targetFor=(r:Item)=>r.kind!=='multiplayer'?undefined:r.lobbyCode?'managed:'+r.lobbyCode:r.key.split(':')[1];
 const route=(r:Item):RouteId=>r.kind==='multiplayer'?'arena':r.kind==='collective_challenge'||r.kind==='collaboration'?'team':'practice';
 return <section className="settings-card v8-activity"><h2>{tr('Ιστορικό δραστηριοτήτων','Activity timeline')}</h2><p>{tr('Καταστάσεις από τον διακομιστή. Οι ληγμένες δραστηριότητες δεν επανυποβάλλονται.','Server-observed states. Expired activities are never resubmitted.')}</p>
 <div className="v8-challenge-form"><label htmlFor="individual-target">{tr('Ατομική πρόκληση: ερωτήσεις εξάσκησης σε 24 ώρες','Individual challenge: practice questions in 24 hours')}</label><input id="individual-target" type="number" min={1} max={50} value={target} disabled={busy||!!op.current} onChange={e=>setTarget(Number(e.target.value))}/><Button disabled={busy||!Number.isInteger(target)||target<1||target>50} onClick={()=>void start()}>{op.current?tr('Επανάληψη','Retry'):tr('Νέα πρόκληση','New challenge')}</Button><Button variant="secondary" disabled={busy} onClick={()=>void load()}>{tr('Ανανέωση','Refresh')}</Button></div>
 {error&&<p role="alert">{error}</p>}{!page&&!error&&<p role="status">{tr('Φόρτωση…','Loading…')}</p>}{page&&rows.length===0&&<p>{tr('Δεν υπάρχουν δραστηριότητες.','No activities.')}</p>}
 <div className="v8-history">{rows.map(r=><article key={r.key}><div><strong>{r.title??labels[r.kind]}</strong><small>{new Date(r.createdAt).toLocaleString(el?'el-GR':'en-GB',{timeZone:'Europe/Athens'})} · {statuses[r.state]}</small>{r.kind==='individual_challenge'&&<Progress value={Math.min(100,r.progress/Math.max(1,r.target)*100)} name={r.title??labels[r.kind]} label={r.progress+'/'+r.target}/>}</div>{(r.resumable||r.lobbyCode)&&<Button variant="secondary" onClick={()=>go(route(r),targetFor(r))}>{r.lobbyCode&&!r.resumable?tr('Άνοιγμα δωματίου','Open lobby'):tr('Συνέχεια','Resume')}</Button>}</article>)}</div>
 {page?.nextCursor&&<Button disabled={busy} onClick={()=>void load(page.nextCursor!)}>{tr('Περισσότερες δραστηριότητες','More activities')}</Button>}</section>
}
