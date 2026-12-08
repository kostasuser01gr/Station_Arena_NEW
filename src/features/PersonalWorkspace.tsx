import {stationDay,useStationDay} from '../services/station-clock';
import {learningPaths} from '../data/content';
import {useEffect,useRef,useState} from 'react';
import {useApp} from '../app/AppContext';
import {Button,Progress} from '../components/Ui';
import {api,ApiError,type PracticeRound} from '../services/api';
import type {Preferences,RouteId,Attempt} from '../domain/models';
import {ActivityHistory} from './ActivityHistory';
import {levelFromXp} from '../engines/learning';
type Page={items:(Attempt&{mode:'practice'|'exam'|'multiplayer'})[];nextCursor:string|null};
type Activities={practice:PracticeRound|null;exam:{id:string;expires:number}|null;room:{id:string;status:string;lobbyCode?:string}|null;observedAt:number};
type Patch=Partial<Pick<Preferences,'locale'|'theme'|'dailyGoal'|'avatar'|'shareContributions'>>;
type Pending={operationId:string;expectedRevision:number;locale:Preferences['locale'];theme:Preferences['theme'];dailyGoal:number;avatar:Preferences['avatar'];shareContributions:boolean};
export function PersonalPreferences(){
 const {state,dispatch}=useApp(),el=state.locale==='el',prefs=state.preferences;
 const [status,setStatus]=useState<'saved'|'saving'|'offline'|'failed'|'conflict'>('saved');
 const pending=useRef<Pending|null>(null),saving=useRef(false);
 async function send(){
  const profileId=state.profile?.id;
  if(!profileId||!pending.current||saving.current)return;
  if(!navigator.onLine){setStatus('offline');return}
  saving.current=true;setStatus('saving');
  try{const r=await api<{preferences:Preferences}>('v8/preferences',pending.current);dispatch({type:'SET_PREFERENCES',profileId,preferences:r.preferences});pending.current=null;setStatus('saved')}
  catch(e){if(e instanceof ApiError&&e.status===409){pending.current=null;setStatus('conflict');try{dispatch({type:'SET_PREFERENCES',profileId,preferences:await api<Preferences>('v8/preferences')})}catch{setStatus('failed')}}else setStatus(navigator.onLine?'failed':'offline')}
  finally{saving.current=false}
 }
 function change(patch:Patch){if(!prefs||pending.current||saving.current)return;const next={...prefs,...patch};pending.current={operationId:crypto.randomUUID(),expectedRevision:prefs.revision,locale:next.locale,theme:next.theme,dailyGoal:next.dailyGoal,avatar:next.avatar,shareContributions:next.shareContributions};void send()}
 const locked=status==='saving'||!!pending.current;
 const labels={saved:el?'Αποθηκευμένο στον διακομιστή':'Saved on server',saving:el?'Αποθήκευση…':'Saving…',offline:el?'Εκτός σύνδεσης — δεν αποθηκεύτηκε':'Offline — not saved',failed:el?'Η αποθήκευση απέτυχε':'Save failed',conflict:el?'Άλλη συσκευή ενημέρωσε τις ρυθμίσεις. Εμφανίζονται οι τελευταίες επιβεβαιωμένες τιμές.':'Another device changed settings. Latest confirmed values shown.'};
 if(!prefs)return <section className="settings-card" role="status">{el?'Οι ρυθμίσεις δεν είναι διαθέσιμες.':'Settings unavailable.'}</section>;
 return <section className="settings-card v8-preferences"><h2>{el?'Προσωπικές προτιμήσεις':'Personal preferences'}</h2><p role="status">{labels[status]}</p>
 <label>{el?'Γλώσσα':'Language'}<select aria-label={el?'Γλώσσα':'Language'} disabled={locked} value={prefs.locale} onChange={e=>change({locale:e.target.value as Preferences['locale']})}><option value="el">Ελληνικά</option><option value="en">English</option></select></label>
 <label>{el?'Εμφάνιση':'Theme'}<select disabled={locked} value={prefs.theme} onChange={e=>change({theme:e.target.value as Preferences['theme']})}><option value="light">{el?"Φωτεινή":"Light"}</option><option value="dark">{el?"Σκούρα":"Dark"}</option><option value="oled">OLED</option><option value="contrast">{el?"Υψηλή αντίθεση":"High contrast"}</option></select></label>
 <label>{el?'Ημερήσιος στόχος':'Daily learning goal'}<select disabled={locked} value={prefs.dailyGoal} onChange={e=>change({dailyGoal:Number(e.target.value)})}>{Array.from({length:50},(_,i)=><option key={i+1} value={i+1}>{i+1}</option>)}</select></label>
 <label>{el?'Χρώμα avatar':'Avatar color'}<select disabled={locked} value={prefs.avatar} onChange={e=>change({avatar:e.target.value as Preferences['avatar']})}>{(['mint','blue','amber','violet'] as const).map(x=><option key={x} value={x}>{el?{mint:'Μέντα',blue:'Μπλε',amber:'Κεχριμπάρι',violet:'Μωβ'}[x]:x}</option>)}</select></label>
 <label className="v8-check"><input type="checkbox" disabled={locked} checked={prefs.shareContributions} onChange={e=>change({shareContributions:e.target.checked})}/>{el?'Επιτρέπω προαιρετικές ονομαστικές συνεισφορές στην ομάδα':'Allow optional named team contributions'}</label>
 {!!pending.current&&status!=='saving'&&<div className="settings-actions"><Button onClick={()=>void send()}>{el?'Επανάληψη αποθήκευσης':'Retry save'}</Button><Button variant="ghost" onClick={()=>{pending.current=null;setStatus('saved')}}>{el?'Ακύρωση μη αποθηκευμένης αλλαγής':'Discard unsaved change'}</Button></div>}
 </section>
}
export function PersonalWorkspace({go}:{go:(route:RouteId,roomId?:string)=>void}){
 const {state}=useApp(),el=state.locale==='el',profile=state.profile;
 const [page,setPage]=useState<Page|null>(null),[items,setItems]=useState<Page['items']>([]),[activities,setActivities]=useState<Activities|null>(null),[error,setError]=useState<null|'history'|'page'>(null),[activitiesError,setActivitiesError]=useState(false),[busy,setBusy]=useState(false);
 const day=useStationDay(),level=levelFromXp(state.totals.xp),today=state.attempts.filter(a=>stationDay(a.completedAt)===day).length;
 useEffect(()=>{let active=true;setItems([]);setPage(null);setActivities(null);setError(null);setActivitiesError(false);void api<Page>('v8/history?limit=25').then(p=>{if(active){setPage(p);setItems(p.items)}}).catch(()=>{if(active)setError('history')});void api<Activities>('v8/activities').then(a=>{if(active)setActivities(a)}).catch(()=>{if(active)setActivitiesError(true)});return()=>{active=false}},[profile?.id]);
 async function more(){if(busy||!page?.nextCursor)return;setBusy(true);setError(null);try{const p=await api<Page>('v8/history?limit=25&cursor='+encodeURIComponent(page.nextCursor));setItems(old=>[...old,...p.items.filter(x=>!old.some(y=>y.id===x.id))]);setPage(p)}catch{setError('page')}finally{setBusy(false)}}
 const achievements=[{target:1,label:el?'Πρώτη ολοκλήρωση':'First completion'},{target:25,label:el?'Σταθερή εξάσκηση':'Consistent practice'},{target:100,label:el?'100 ολοκληρώσεις':'100 completions'}];
 return <main className="v8-profile"><div className="page-heading"><div><p className="eyebrow">{el?'Ο ΔΙΚΟΣ ΣΟΥ ΧΩΡΟΣ':'YOUR WORKSPACE'}</p><h1>{profile?.displayName}</h1><p>{el?'Η πρόοδός σου σε όλες τις επιβεβαιωμένες συνεδρίες.':'Your progress across confirmed sessions.'}</p></div><span className={'v8-avatar v8-avatar-'+(state.preferences?.avatar??'mint')}>{profile?.displayName[0]?.toUpperCase()}</span></div>
 <section className="hero-grid"><article className="continue-card"><div className="continue-copy"><span className="card-kicker">{el?'ΣΤΟΧΟΣ ΣΗΜΕΡΑ':'TODAY’S GOAL'}</span><h2>{Math.min(today,state.dailyGoal)}/{state.dailyGoal}</h2><Progress value={Math.min(100,today/state.dailyGoal*100)} name={el?"Ημερήσιος στόχος εξάσκησης":"Daily practice goal"}/><Button onClick={()=>go('practice')}>{el?'Συνέχισε τη μάθηση':'Continue learning'}</Button></div></article><article className="level-card"><div className="level-top"><span>{el?'ΕΠΙΠΕΔΟ':'LEVEL'}</span><strong>{level.level}</strong></div><h3>{state.totals.xp} XP</h3><Progress value={level.progress} name={el?"Πρόοδος προς το επόμενο επίπεδο":"Progress toward the next level"}/><p>{state.totals.attempts} {el?'ολοκληρωμένες προσπάθειες':'completed attempts'}</p></article></section>
 <div className="v8-panel-grid"><section className="settings-card"><h2>{el?'Συνέχεια δραστηριοτήτων':'Resume activities'}</h2>{activitiesError?<p role="alert">{el?"Οι ενεργές δραστηριότητες δεν φορτώθηκαν.":"Active activities could not be loaded."}</p>:activities===null?<p role="status">{el?'Ανάκτηση κατάστασης…':'Retrieving state…'}</p>:!activities.practice&&!activities.exam&&!activities.room?<p>{el?'Δεν υπάρχει ενεργή δραστηριότητα.':'No active activity.'}</p>:<div className="settings-actions">{activities.practice&&<Button onClick={()=>go('practice')}>{el?'Συνέχεια εξάσκησης':'Resume practice'}</Button>}{activities.exam&&<Button onClick={()=>go('practice')}>{el?'Συνέχεια εξέτασης':'Resume exam'}</Button>}{activities.room&&<Button onClick={()=>go('arena',activities.room?.lobbyCode?'managed:'+activities.room.lobbyCode:activities.room?.id)}>{el?'Επιστροφή στην αρένα':'Return to arena'}</Button>}</div>}<p>{el?'Μόνο απαντήσεις που επιβεβαιώθηκαν από τον διακομιστή έχουν αποθηκευτεί.':'Only server-confirmed answers are saved.'}</p></section>
 <section className="settings-card"><h2>{el?'Ορόσημα':'Milestones'}</h2>{achievements.map(a=><div className="v8-milestone" key={a.target}><span>{a.label}</span><strong>{state.totals.attempts>=a.target?'✓':Math.min(a.target,state.totals.attempts)+'/'+a.target}</strong></div>)}<Button variant="secondary" onClick={()=>go('analytics')}>{el?'Προσωπικές επιδόσεις':'Personal insights'}</Button></section></div>
 <ActivityHistory go={go}/>
 <section className="settings-card"><h2>{el?'Πλήρες προσωπικό ιστορικό':'Complete personal history'}</h2>{error&&<p role="alert">{error==="page"?(el?"Η επόμενη σελίδα δεν φορτώθηκε.":"Next page unavailable."):(el?"Αδυναμία φόρτωσης ιστορικού.":"History unavailable.")}</p>}{items.length===0&&page&&<p>{el?'Δεν υπάρχουν ολοκληρωμένες προσπάθειες.':'No completed attempts.'}</p>}<div className="v8-history">{items.map(a=><article key={a.id}><div><strong>{learningPaths.find(p=>p.id===a.categoryId)?.title[state.locale]??a.categoryId}</strong><small>{new Date(a.completedAt).toLocaleString(state.locale==='el'?'el-GR':'en-GB',{timeZone:'Europe/Athens'})} · {({practice:el?"Εξάσκηση":"Practice",exam:el?"Εξέταση":"Exam",multiplayer:el?"Αρένα":"Arena"} as Record<string,string>)[a.mode]??(el?"Εκπαίδευση":"Training")}</small></div><span>{a.correct?'✓':'×'} {a.points} XP</span></article>)}</div>{page?.nextCursor&&<Button disabled={busy} onClick={()=>void more()}>{el?'Περισσότερο ιστορικό':'Load more history'}</Button>}</section>
 <div className="settings-actions"><Button variant="secondary" onClick={()=>go('learn')}>{el?'Προτάσεις μάθησης':'Learning recommendations'}</Button><Button variant="secondary" onClick={()=>go('settings')}>{el?'Ρυθμίσεις και ανάκτηση':'Settings & recovery'}</Button></div>
 </main>
}
