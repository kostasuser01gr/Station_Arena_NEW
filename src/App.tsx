import { lazy, Suspense, useEffect, useMemo, useRef, useState } from "react";
import { AppProvider, useApp } from "./app/AppContext";
import { Button, EmptyState, Progress } from "./components/Ui";
import { Icon } from "./design-system/Icon";
import { learningPaths, missions } from "./data/content";
import type { RouteId } from "./domain/models";
import { levelFromXp, masteryFor, missionProgress, normalizeSearch } from "./engines/learning";
const CloudPractice=lazy(()=>import("./features/CloudPlay").then(m=>({default:m.CloudPractice})));
const ArenaWorkspace=lazy(()=>import("./features/ArenaWorkspace").then(m=>({default:m.ArenaWorkspace})));
import { ArenaInbox } from "./features/ArenaInvitations";
import { api, ApiError, type ProfileData } from "./services/api";
import { lastRoomViewed, rememberRoomViewed } from "./services/room-resume";
import { stationDay, useStationDay } from "./services/station-clock";
import {RecoveryEntry,RecoverySettings} from "./features/Recovery";
import {deviceRequestsDataSaving,optionalRefreshGovernor} from "./services/optional-refresh";
import { exportProgress } from "./services/storage";
import { recommendations } from "./engines/recommendations";
import {PersonalWorkspace,PersonalPreferences} from "./features/PersonalWorkspace";
const TeamHub=lazy(()=>import("./features/TeamHub").then(m=>({default:m.TeamHub})));
import type {Preferences} from "./domain/models";

const copy = {
  el: { team:"Ομάδα", profile:"Προφίλ", home: "Αρχική", learn: "Μάθηση", practice: "Εξάσκηση", arena: "Αρένα", manual: "Εγχειρίδιο", analytics: "Επιδόσεις", settings: "Ρυθμίσεις", search: "Αναζήτηση ή εντολή…", greeting: "Καλημέρα", station: "Σταθμός Αεροδρομίου Ηρακλείου", goal: "Σημερινός στόχος", question: "ερωτήσεις", start: "Έναρξη εξάσκησης" },
  en: { team:"Team hub", profile:"My profile", home: "Home", learn: "Learn", practice: "Practice", arena: "Arena", manual: "Manual", analytics: "Insights", settings: "Settings", search: "Search or command…", greeting: "Good morning", station: "Heraklion Airport Station", goal: "Today’s goal", question: "questions", start: "Start practice" },
};

const nav: Array<[RouteId, string]> = [["home", "home"], ["profile","user"], ["team","team"], ["learn", "learn"], ["practice", "bolt"], ["arena", "arena"], ["manual", "manual"], ["analytics", "chart"]];

const displayKey="station-arena-open:display";
const pendingKey="station-arena-open:attempt-pending";
const logoutKey="station-arena-open:logout";
const getLocal=(key:string)=>{try{return localStorage.getItem(key)}catch{return null}};
const setLocal=(key:string,value:string|null)=>{try{if(value===null)localStorage.removeItem(key);else localStorage.setItem(key,value)}catch{/* Cookies still protect authentication. */}};
const serializeEntry=(operation:()=>Promise<void>)=>navigator.locks?.request("station-arena-open-entry",operation)??operation();
function PlayerEntry({ onSessionCreated }: { onSessionCreated: () => void }) {
  const { state, dispatch } = useApp(), el=state.locale==="el";
  const [name, setName] = useState(()=>getLocal(displayKey)??"");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [invalidName, setInvalidName] = useState(false);
  const [retryExpired,setRetryExpired]=useState(false);
  const pending=useRef(false),inFlight=useRef(false);
  const success=()=>{pending.current=false;setLocal(pendingKey,null);onSessionCreated()};
  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if(inFlight.current||!name.trim())return;
    inFlight.current=true;setBusy(true);setError("");setInvalidName(false);setRetryExpired(false);
    try {
      await serializeEntry(async()=>{
        await api('register/prepare',{resume:pending.current||getLocal(pendingKey)==='pending'});
        pending.current=true;setLocal(pendingKey,"pending");
        const r=await api<{profile:{displayName:string}}>('login',{name});
        setLocal(displayKey,r.profile.displayName);success();
      });
    } catch(e) {
      const status=e instanceof ApiError?e.status:0;
      if(status===409)setRetryExpired(true);
      if(status===400){pending.current=false;setLocal(pendingKey,null);setInvalidName(true)}
      setError(status===400?(el?'Χρησιμοποίησε ελληνικούς ή λατινικούς χαρακτήρες για το όνομα.':'Use Greek or Latin letters for your first name.'):
        status===409?(el?'Δεν μπορεί να συνεχιστεί η προηγούμενη εγγραφή. Έλεγξε αν υπάρχει ήδη συνεδρία ή κάνε ανάκτηση πριν ξεκινήσεις ξανά.':'The earlier registration cannot continue. Check for an existing session or recover before starting again.'):
        status===429?(el?'Προσωρινό όριο εγγραφών. Δοκίμασε ξανά σε λίγο.':'Temporary registration limit. Try again shortly.'):
        (el?'Η εγγραφή δεν είναι προσωρινά διαθέσιμη. Δοκίμασε ξανά χωρίς να αλλάξεις όνομα.':'Registration is temporarily unavailable. Retry without changing the name.'));
    } finally {inFlight.current=false;setBusy(false);}
  };
  return <main className="entry">
    <section className="entry-panel">
      <div className="brand brand-large"><span className="brand-mark">S<span>A</span></span><div><strong>STATION ARENA</strong><small>{el?"ΜΑΘΗΣΗ • ΠΑΙΧΝΙΔΙ • ΠΡΟΟΔΟΣ":"LEARN • COMPETE • GROW"}</small></div></div>
      <div className="entry-copy">
        <div className="entry-language"><label htmlFor="entry-language">{el?"Γλώσσα":"Language"}</label>
          <select id="entry-language" value={state.locale} onChange={event=>dispatch({type:"SET_LOCALE",locale:event.currentTarget.value==="en"?"en":"el"})}>
            <option lang="el" value="el">Ελληνικά</option>
            <option lang="en" value="en">English</option>
          </select>
        </div>
        <h1>{el?"Καλώς ήρθες στην αρένα γνώσης.":"Welcome to the knowledge arena."}</h1>
        <p>{el?"Εξάσκηση, σενάρια και μετρήσιμη πρόοδος για την καθημερινή λειτουργία του σταθμού.":"Practice, scenarios and measurable progress for daily station operations."}</p>
      </div>
      <form onSubmit={submit} className="entry-form">
        <label htmlFor="player-name">{el?"Μικρό όνομα για νέο προφίλ":"First name for a new profile"}</label>
        <div className="name-input"><Icon name="user"/><input id="player-name" value={name} onChange={(e) => { setName(e.target.value); setError(""); setInvalidName(false); }} aria-invalid={invalidName || undefined} aria-describedby={error ? "player-name-error" : undefined} type="text" autoComplete="given-name" maxLength={96} required placeholder={el?"Το μικρό σου όνομα":"Your first name"} autoFocus/></div>
        {error && <p id="player-name-error" className="field-error" role="alert">{error}</p>}
        <Button disabled={busy||!name.trim()||retryExpired} type="submit" icon="arrow">{el?"Δημιουργία νέου προφίλ":"Create new profile"}</Button>
        {retryExpired&&<Button disabled={busy} type="button" variant="secondary" onClick={onSessionCreated}>{el?"Έλεγχος υπάρχουσας συνεδρίας":"Check existing session"}</Button>}
        {retryExpired&&<Button disabled={busy} type="button" variant="ghost" onClick={async()=>{setBusy(true);try{await serializeEntry(async()=>{await api('register/reset',{});pending.current=false;setLocal(pendingKey,null);setRetryExpired(false);setError('')})}catch{setError(el?'Δοκίμασε ξανά αργότερα.':'Try again later.')}finally{setBusy(false)}}}>{el?"Εγκατάλειψη προηγούμενης εγγραφής":"Discard earlier registration attempt"}</Button>}
        <p className="privacy-note">{el?"Το όνομα εμφανίζεται στα κοινόχρηστα μέρη όπου συμμετέχεις, αλλά δεν ανοίγει υπάρχον προφίλ. Η πρόοδος μένει στον διακομιστή.":"Your name is displayed in shared spaces you use, but it does not unlock an existing profile. Progress is kept on the server."}</p>
      </form>
      <p className="privacy-note">{el?"Έχεις ήδη πρόοδο; Χρησιμοποίησε τον ίδιο browser ή τον προαιρετικό κωδικό ανάκτησης. Νέα εγγραφή δεν επαναφέρει παλαιό προφίλ.":"Already have progress? Use the same browser or your optional recovery code. A new registration does not restore an existing profile."}</p>
      <RecoveryEntry onSessionCreated={success}/>
    </section>
    <aside className="entry-visual" aria-hidden="true"><div className="arena-orbit orbit-one"/><div className="arena-orbit orbit-two"/><div className="entry-score"><span>{el?'ΗΜΕΡΗΣΙΟΣ ΣΤΟΧΟΣ':'DAILY OBJECTIVE'}</span><strong>+120 XP</strong><small>{el?'Η γνώση χτίζεται βήμα βήμα':'Knowledge compounds'}</small></div></aside>
  </main>;
}

function Shell() {
  const { state, dispatch } = useApp();
  const t = copy[state.locale];
  const [palette, setPalette] = useState(false);
  const [mobileMenu, setMobileMenu] = useState(false);
  const [online,setOnline]=useState(navigator.onLine);
  useEffect(()=>{const update=()=>setOnline(navigator.onLine);window.addEventListener('online',update);window.addEventListener('offline',update);return()=>{window.removeEventListener('online',update);window.removeEventListener('offline',update)}},[]);
  useEffect(() => {
    const listener = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") { e.preventDefault(); setPalette((v) => !v); }
      if (e.key === "Escape") setPalette(false);
    };
    window.addEventListener("keydown", listener);
    return () => window.removeEventListener("keydown", listener);
  }, []);
  const contentRef=useRef<HTMLDivElement>(null);
  const mobileToggle=useRef<HTMLButtonElement>(null);
  const sidebarRef=useRef<HTMLElement>(null);
  useEffect(() => {
    if (!mobileMenu) return;
    const frame = requestAnimationFrame(() => sidebarRef.current?.querySelector<HTMLButtonElement>("nav button")?.focus({ preventScroll: true }));
    return () => cancelAnimationFrame(frame);
  }, [mobileMenu]);
  const previousRoute=useRef(state.route);
  useEffect(()=>{if(previousRoute.current!==state.route){previousRoute.current=state.route;contentRef.current?.focus()}},[state.route]);
  useEffect(()=>{if(state.profile?.id&&lastRoomViewed(state.profile.id))dispatch({type:"SET_ROUTE",route:"arena"})},[state.profile?.id,dispatch]);
  const go = (route: RouteId, category?: string, review?: boolean) => { if(state.profile?.id){if(route!=="arena")rememberRoomViewed(state.profile.id,null);else if(category&&/^[a-f0-9]{24}$/.test(category))rememberRoomViewed(state.profile.id,category)}if (mobileMenu && route === state.route) contentRef.current?.focus(); dispatch({ type: "SET_ROUTE", route, category, review }); setMobileMenu(false); window.scrollTo({ top: 0, behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches?"auto":"smooth" }); };
  return <div className="app-shell">
    <aside id="workspace-sidebar" ref={sidebarRef} className={`sidebar ${mobileMenu ? "mobile-open" : ""}`} onKeyDown={(event) => {
      if (event.key === "Escape" && mobileMenu) {
        event.preventDefault();
        setMobileMenu(false);
        mobileToggle.current?.focus();
      }
    }}>
      <div className="brand"><span className="brand-mark">S<span>A</span></span><div><strong>STATION ARENA</strong><small>{state.locale==='el'?'ΗΡΑΚΛΕΙΟ • ΕΛΛΑΔΑ':'HERAKLION • GR'}</small></div></div>
      <nav aria-label={state.locale==="el"?"Κύρια πλοήγηση":"Primary navigation"}>
        <span className="nav-label">{state.locale === "el" ? "ΧΩΡΟΣ ΕΡΓΑΣΙΑΣ" : "WORKSPACE"}</span>
        {nav.map(([route, icon]) => <button key={route} className={state.route === route ? "active" : ""} aria-current={state.route===route?"page":undefined} onClick={() => go(route)}><Icon name={icon}/><span>{t[route]}</span>{route === "arena" && <i aria-hidden="true">{state.locale==="el"?"ΖΩΝΤΑΝΑ":"LIVE"}</i>}</button>)}
      </nav>
      <div className="sidebar-spacer"/>
      <div className="connection"><span/><div><strong>{state.locale === "el" ? "Συνδεδεμένος" : "Connected"}</strong><small>{state.locale === "el" ? "Συνεδρία διακομιστή" : "Server session"}</small></div></div>
      <button className="profile-chip" onClick={() => go("profile")}><span>{state.profile?.displayName.slice(0, 1).toUpperCase()}</span><div><strong>{state.profile?.displayName}</strong><small>{state.locale === "el" ? "Μαθητευόμενος" : "Learner"}</small></div><Icon name="settings" size={17}/></button>
    </aside>
    <div className="main-column">
      <header className="topbar">
        <button className="mobile-brand" ref={mobileToggle} aria-controls="workspace-sidebar" onClick={() => setMobileMenu((v) => !v)} aria-label={state.locale==="el"?"Μενού":"Menu"} aria-expanded={mobileMenu}><span className="brand-mark">S<span>A</span></span></button>
        <button className="command-trigger" aria-haspopup="dialog" aria-expanded={palette} onClick={() => setPalette(true)}><Icon name="search" size={18}/><span>{t.search}</span><kbd>⌘ K</kbd></button>
        <div className="top-actions"><span className="status-pill" role="status"><Icon name="wifi" size={15}/>{online?(state.locale==="el"?"Σε σύνδεση":"Online"):(state.locale==="el"?"Εκτός σύνδεσης":"Offline")}</span><button aria-label={state.locale==="el"?"Ρυθμίσεις εμφάνισης":"Appearance settings"} onClick={() => go("settings")}><Icon name="sun"/></button><button className="avatar" aria-label={state.locale==="el"?"Ρυθμίσεις προφίλ":"Profile settings"} onClick={() => go("settings")}>{state.profile?.displayName.slice(0, 1).toUpperCase()}</button></div>
      </header>
      <ArenaInbox onJoin={code=>go("arena","managed:"+code)}/>
      <div className="route-content" ref={contentRef} tabIndex={-1} role="region" aria-label={t[state.route]}>
        <Suspense fallback={<p role="status">{state.locale==="el"?"Φόρτωση ενότητας…":"Loading section…"}</p>}>
        {state.route === "home" && <Dashboard go={go}/>}
        {state.route === "profile" && <PersonalWorkspace go={go}/>}
        {state.route === "team" && <TeamHub/>}
        {state.route === "learn" && <Learning go={go}/>}
        {state.route === "practice" && <CloudPractice/>}
        {state.route === "arena" && <ArenaWorkspace/>}
        {state.route === "manual" && <Manual/>}
        {state.route === "analytics" && <Analytics go={go}/>}
        {state.route === "settings" && <Settings/>}
        </Suspense>
      </div>
    </div>
    <nav className="bottom-nav" aria-label={state.locale==="el"?"Πλοήγηση κινητού":"Mobile navigation"}>{nav.filter(([route])=>["home","profile","team","practice","arena"].includes(route)).map(([route, icon]) => <button key={route} className={state.route === route ? "active" : ""} aria-current={state.route===route?"page":undefined} onClick={() => go(route)}><Icon name={icon}/><span>{t[route]}</span></button>)}</nav>
    {palette && <CommandPalette close={() => setPalette(false)} go={go}/>}
  </div>;
}

function Dashboard({ go }: { go: (route: RouteId) => void }) {
  const { state } = useApp();
  const t = copy[state.locale];
  const xp = state.totals.xp;
  const level = levelFromXp(xp);
  const correct = state.totals.correct;
  const day=useStationDay();
  const attemptsToday=state.attempts.filter(a=>stationDay(a.completedAt)===day);
  const todayAttempts=attemptsToday.length;
  const accuracy = state.totals.attempts ? Math.round(correct / state.totals.attempts * 100) : null;
  return <main>
    <div className="page-heading"><div><p className="eyebrow">{t.station}</p><h1>{t.greeting}, {state.profile?.displayName.split(" ")[0]}.</h1><p>{state.locale === "el" ? "Κάθε μικρή επανάληψη χτίζει επιχειρησιακή αυτοπεποίθηση." : "Every focused repetition builds operational confidence."}</p></div></div>
    <p className="privacy-note">{state.locale==="el"?"Προστάτεψε την πρόοδό σου με προαιρετικό κωδικό ανάκτησης.":"Protect your progress with an optional recovery code."} <Button variant="ghost" onClick={()=>go("settings")}>{state.locale==="el"?"Ρυθμίσεις ανάκτησης":"Recovery settings"}</Button></p>
    <section className="hero-grid">
      <article className="continue-card">
        <div className="continue-copy"><span className="card-kicker">{state.locale === "el" ? "ΠΡΟΤΕΙΝΟΜΕΝΗ ΕΝΕΡΓΕΙΑ" : "RECOMMENDED NEXT"}</span><h2>{state.attempts.length ? (state.locale === "el" ? "Συνέχισε την καθημερινή εξάσκηση" : "Continue your daily practice") : (state.locale === "el" ? "Ξεκίνα την πρώτη σου διαδρομή" : "Start your first learning path")}</h2><p>{state.locale === "el" ? "Μια σύντομη συνεδρία προσαρμοσμένη στις διαθέσιμες εγκεκριμένες ερωτήσεις." : "A short session based on the available approved questions."}</p><div className="continue-meta"><span><Icon name="bolt" size={16}/> {state.locale==='el'?'5–7 λεπτά':'5–7 min'}</span><span>•</span><span>{state.counts.reduce((sum,c)=>sum+c.n,0)} {t.question}</span></div><Button onClick={() => go("practice")} icon="arrow">{t.start}</Button></div>
        <div className="goal-ring" role="progressbar" aria-label={state.locale === "el" ? "Ημερήσιος στόχος εξάσκησης" : "Daily practice goal"} aria-valuemin={0} aria-valuemax={state.dailyGoal} aria-valuenow={Math.min(todayAttempts, state.dailyGoal)} style={{ "--progress": `${Math.min(100, todayAttempts / state.dailyGoal * 100)}%` } as React.CSSProperties}><div><strong>{Math.min(todayAttempts, state.dailyGoal)}/{state.dailyGoal}</strong><span>{state.locale === "el" ? "σήμερα" : "today"}</span></div></div>
      </article>
      <article className="level-card"><div className="level-top"><span>{state.locale === "el" ? "ΕΠΙΠΕΔΟ" : "LEVEL"}</span><strong>{level.level}</strong></div><h3>{state.locale === "el" ? "Εξερευνητής Γνώσης" : "Knowledge Explorer"}</h3><Progress value={level.progress} name={state.locale === "el" ? "Πρόοδος προς το επόμενο επίπεδο" : "Progress toward the next level"}/><div className="level-bottom"><span>{xp} XP</span><span>{level.next} XP</span></div></article>
    </section>
    <section className="stats-row">
      <article><span className="stat-icon mint"><Icon name="check"/></span><div><small>{state.locale === "el" ? "Ακρίβεια" : "Accuracy"}</small><strong>{accuracy === null ? "—" : `${accuracy}%`}</strong><em>{accuracy === null ? (state.locale === "el" ? "Δεν υπάρχουν δεδομένα" : "No data yet") : `${correct}/${state.totals.attempts}`}</em></div></article>
      <article><span className="stat-icon blue"><Icon name="learn"/></span><div><small>{state.locale === "el" ? "Απαντήσεις" : "Answers"}</small><strong>{state.totals.attempts}</strong><em>{state.locale === "el" ? "πραγματικές προσπάθειες" : "recorded attempts"}</em></div></article>
      <article><span className="stat-icon amber"><Icon name="bolt"/></span><div><small>{state.locale === "el" ? "Συνολικά XP" : "Total XP"}</small><strong>{xp}</strong><em>{state.locale === "el" ? "από ολοκληρώσεις" : "from completions"}</em></div></article>
    </section>
    <div className="section-heading"><div><span className="eyebrow">{state.locale === "el" ? "ΣΗΜΕΡΙΝΗ ΕΣΤΙΑΣΗ" : "TODAY’S FOCUS"}</span><h2>{state.locale === "el" ? "Ενεργές αποστολές" : "Active missions"}</h2></div><button onClick={() => go("analytics")}>{state.locale === "el" ? "Όλες οι επιδόσεις" : "View insights"} <Icon name="arrow" size={16}/></button></div>
    <section className="mission-grid">{missions.map((mission) => { const progress = missionProgress(mission, attemptsToday); return <article className="mission-card" key={mission.id}><div className="mission-icon"><Icon name={mission.type === "correct" ? "check" : mission.type === "categories" ? "learn" : "bolt"}/></div><div className="mission-body"><h3>{mission.title[state.locale]}</h3><p>{mission.description[state.locale]}</p><Progress value={progress / mission.target * 100} name={mission.title[state.locale]} label={`${progress}/${mission.target}`}/></div><span className="xp-chip">{progress===mission.target?(state.locale==="el"?"Ολοκληρώθηκε":"Completed"):`${progress}/${mission.target}`}</span></article>; })}</section>
    <Achievements/>
  </main>;
}

function CampaignSummary({ go }: { go: (route: RouteId, category?: string) => void }) {
  const { state } = useApp();
  const el=state.locale==="el";
  const stages=learningPaths.map(path=>{
    const total=state.counts.find(c=>c.category===path.id)?.n??0;
    const mastered=Math.min(total,state.mastered.filter(q=>q.category===path.id).length);
    return {path,total,mastered,complete:total>0&&mastered===total};
  });
  const available=stages.filter(s=>s.total>0);
  const completed=available.filter(s=>s.complete).length;
  const next=available.find(s=>!s.complete);
  return <section className="analytics-card" aria-label={el?"Πρόοδος επιχειρησιακής διαδρομής":"Campaign progress"}>
    <div className="section-heading"><div><span className="eyebrow">{el?"ΕΠΙΧΕΙΡΗΣΙΑΚΗ ΔΙΑΔΡΟΜΗ":"CAMPAIGN"}</span><h2>{el?"Επιχειρησιακή διαδρομή":"Operations campaign"}</h2><p>{el?"Κάθε στάδιο ολοκληρώνεται όταν απαντήσεις σωστά τουλάχιστον μία φορά σε κάθε ενεργή ερώτησή του. Η κάλυψη ανανεώνεται όταν αλλάζει το εγκεκριμένο περιεχόμενο.":"Complete a stage by answering every enabled question correctly at least once. Coverage updates as approved content changes."}</p></div></div>
    <p data-testid="campaign-summary">{completed}/{available.length} {el?"διαθέσιμα στάδια":"available stages"}</p>
    <Progress value={available.length?Math.round(completed/available.length*100):0} name={el?"Ολοκληρωμένα στάδια":"Completed stages"} label={el?"Ολοκληρωμένα στάδια":"Completed stages"}/>
    {next&&<Button onClick={()=>go("practice",next.path.id)}>{el?"Συνέχισε τη διαδρομή":"Continue campaign"}: {next.path.title[state.locale]}</Button>}
  </section>;
}
function Achievements(){
  const {state}=useApp();const el=state.locale==="el";
  const earned=[
    {id:"first-correct",title:el?"Πρώτη επιτυχία":"First success",value:state.totals.correct,target:1},
    {id:"ten-answers",title:el?"Δέκα απαντήσεις":"Ten answers",value:state.totals.attempts,target:10},
    {id:"hundred-answers",title:el?"Εκατό απαντήσεις":"One hundred answers",value:state.totals.attempts,target:100},
    {id:"xp-1000",title:el?"1000 XP":"1000 XP",value:state.totals.xp,target:1000}
  ];
  return <section aria-label={el?"Επιτεύγματα":"Achievements"}><div className="section-heading"><div><span className="eyebrow">{el?"ΕΠΙΤΕΥΓΜΑΤΑ":"ACHIEVEMENTS"}</span><h2>{el?"Επιτεύγματα":"Achievements"}</h2></div></div><div className="mission-grid">{earned.map(a=><article key={a.id} className="mission-card" data-testid={a.id}><div className="mission-icon"><Icon name={a.value>=a.target?"check":"bolt"}/></div><div className="mission-body"><h3>{a.title}</h3><Progress value={Math.min(100,Math.round(a.value/a.target*100))} name={a.title} label={String(Math.min(a.value,a.target))+"/"+a.target}/></div><span className="xp-chip">{a.value>=a.target?(el?"Κατακτήθηκε":"Earned"):(el?"Σε εξέλιξη":"In progress")}</span></article>)}</div></section>;
}
function Learning({ go }: { go: (route: RouteId, category?: string) => void }) {
  const { state } = useApp();
  return <main><div className="page-heading"><div><p className="eyebrow">{state.locale === "el" ? "12 ΔΙΑΔΡΟΜΕΣ" : "12 LEARNING PATHS"}</p><h1>{state.locale === "el" ? "Βιβλιοθήκη μάθησης" : "Learning library"}</h1><p>{state.locale === "el" ? "Η δομή είναι έτοιμη για εγκεκριμένο περιεχόμενο. Τα διαθέσιμα παραδείγματα επισημαίνονται καθαρά." : "The structure is ready for approved content. Available examples are clearly labeled."}</p></div><Button onClick={() => go("practice")} icon="bolt">{state.locale === "el" ? "Γρήγορη εξάσκηση" : "Quick practice"}</Button></div>
    <section className="settings-card recommendation-card" aria-label={state.locale==="el"?"Προτάσεις μάθησης":"Learning recommendations"}><h2>{state.locale==="el"?"Η επόμενη αποστολή σου":"Your next learning mission"}</h2><p>{state.locale==="el"?"Προτάσεις από την πρόσφατη ολοκληρωμένη πρόοδο. Η επιλογή παραμένει δική σου.":"Recommendations from recent completed progress. The choice remains yours."}</p>{recommendations(state.attempts,state.counts,state.mastered,Date.now()).slice(0,3).map(r=>{const path=learningPaths.find(p=>p.id===r.category);if(!path)return null;return <div className="recommendation-row" key={r.category}><div><strong>{path.title[state.locale]}</strong><p>{r.due>0?(state.locale==="el"?"Πιθανές επαναλήψεις: ":"Suggested reviews: ")+r.due:(state.locale==="el"?"Κάλυψη γνώσης: ":"Mastered coverage: ")+r.coverage+"%"}</p></div><Button variant="secondary" onClick={()=>go("practice",r.category)}>{state.locale==="el"?"Εξάσκηση":"Practice"}</Button></div>})}</section>
    <CampaignSummary go={go}/><section className="path-grid">{learningPaths.map((path) => { const mastery = masteryFor(path.id, state.attempts); const total=state.counts.find(q=>q.category===path.id)?.n??0;const mastered=Math.min(total,state.mastered.filter(q=>q.category===path.id).length);const available=total>0; return <article className="path-card" key={path.id}><div className="path-number">{String(path.number).padStart(2, "0")}</div><span className="path-icon"><Icon name={path.icon}/></span><h2>{path.title[state.locale]}</h2><p>{path.description[state.locale]}</p><div className="path-meta"><span>{state.counts.find(c=>c.category===path.id)?.n??0} {state.locale === "el" ? "ερωτήσεις" : "questions"}</span><span>{mastery === null ? (state.locale === "el" ? "Χωρίς πρόοδο" : "No progress") : `${mastery}% ${state.locale==="el"?"κατάκτηση":"mastery"}`}</span></div><Progress value={mastery ?? 0} name={path.title[state.locale]} valueText={mastery === null ? (state.locale === "el" ? "Χωρίς πρόοδο" : "No progress") : undefined}/><p data-testid={"campaign-"+path.id}>{mastered}/{total} {state.locale==="el"?"ερωτήσεις κατακτημένες":"questions mastered"}{total>0&&mastered===total?(state.locale==="el"?" · Ολοκληρώθηκε":" · Completed"):""}</p><Button variant={available ? "secondary" : "ghost"} disabled={!available} onClick={() => go("practice", path.id)}>{available ? (state.locale === "el" ? "Άνοιγμα διαδρομής" : "Open path") : (state.locale === "el" ? "Αναμονή περιεχομένου" : "Awaiting content")}</Button></article>; })}</section>
  </main>;
}

function Manual(){const {state}=useApp();return <main><EmptyState title={state.locale==='el'?'Εγχειρίδιο — προστατευμένο περιεχόμενο':'Manual — protected content'} body={state.locale==='el'?'Η δημοσίευση περιεχομένου εκκρεμεί έως την έγκριση.':'Content publication is pending approval.'}/></main>}

function Analytics({ go }: { go: (route: RouteId, category?: string, review?: boolean) => void }) {
  const { state } = useApp();
  const total = state.totals.attempts;
  const correct = state.totals.correct;
  if (!total) return <main><div className="page-heading"><div><p className="eyebrow">{state.locale==="el"?"ΑΝΑΛΥΣΗ ΜΑΘΗΣΗΣ":"LEARNING INTELLIGENCE"}</p><h1>{state.locale === "el" ? "Επιδόσεις & γνώση" : "Performance & mastery"}</h1></div></div><EmptyState icon="chart" title={state.locale === "el" ? "Χρειάζονται πραγματικά δεδομένα" : "Real data is needed"} body={state.locale === "el" ? "Ολοκλήρωσε μια εξάσκηση για να εμφανιστούν ακρίβεια, χρόνοι και κενά γνώσης." : "Complete a practice session to see accuracy, timing and knowledge gaps."} action={<Button onClick={() => go("practice")}>{state.locale === "el" ? "Έναρξη εξάσκησης" : "Start practice"}</Button>}/></main>;
  const categories = learningPaths.map((path) => ({ path, value: masteryFor(path.id, state.attempts) })).filter((item) => item.value !== null);
  const timed = state.attempts.map(a=>a.responseMs).filter((ms): ms is number=>typeof ms==="number"&&Number.isFinite(ms)&&ms>=0);
  const avgTime = timed.length ? (timed.reduce((sum,ms)=>sum+ms,0)/timed.length/1000).toLocaleString(state.locale==="el"?"el-GR":"en-GB",{minimumFractionDigits:1,maximumFractionDigits:1})+" s" : "—";
  return <main><div className="page-heading"><div><p className="eyebrow">{state.locale==="el"?"ΑΝΑΛΥΣΗ ΜΑΘΗΣΗΣ":"LEARNING INTELLIGENCE"}</p><h1>{state.locale === "el" ? "Επιδόσεις & γνώση" : "Performance & mastery"}</h1><p>{state.locale === "el" ? "Οι δείκτες υπολογίζονται μόνο από τις δικές σου ολοκληρωμένες ενέργειες." : "Metrics are calculated only from your completed actions."}</p></div></div><section className="insight-kpis"><article><span>{state.locale === "el" ? "Συνολική ακρίβεια" : "Overall accuracy"}</span><strong>{Math.round(correct / total * 100)}%</strong><small>{correct} / {total}</small></article><article><span>{state.locale === "el" ? "Μέσος χρόνος" : "Average time"}</span><strong data-testid="average-response-time">{avgTime}</strong><small data-testid="timed-sample">{timed.length}/{state.attempts.length} {state.locale === "el" ? "μετρημένες πρόσφατες προσπάθειες" : "timed recent attempts"}</small><small>{state.locale==="el"?"Χρόνος διακομιστή για εξάσκηση/εξέταση· δεν είναι καθαρός χρόνος σκέψης.":"Server elapsed time for practice/exam; not pure thinking time."}</small></article><article><span>{state.locale === "el" ? "Κατηγορίες" : "Categories"}</span><strong>{categories.length}</strong><small>{state.locale === "el" ? "με δεδομένα" : "with data"}</small></article></section>
    <div className="section-heading"><div><h2>{state.locale === "el" ? "Στοχευμένη επανάληψη" : "Targeted revision"}</h2><p>{state.locale === "el" ? "Επανάλαβε ενεργές ερωτήσεις των οποίων η τελευταία ολοκληρωμένη προσπάθεια ήταν λανθασμένη, στις 500 πιο πρόσφατες προσπάθειες." : "Review enabled questions whose latest completed attempt was incorrect, within the most recent 500 attempts."}</p></div><Button onClick={() => go("practice", "", true)}>{state.locale === "el" ? "Επανάληψη λαθών" : "Review mistakes"}</Button></div>
    <section className="analytics-grid"><article className="analytics-card"><h2>{state.locale === "el" ? "Πρόσφατη επίδοση ανά κατηγορία" : "Recent performance by category"}</h2><div className="mastery-list">{categories.map(({ path, value }) => <div key={path.id}><div><span>{path.title[state.locale]}</span><strong>{value}%</strong></div><Progress value={value ?? 0} name={path.title[state.locale]} tone={(value ?? 0) >= 70 ? "mint" : "amber"}/></div>)}</div></article><article className="analytics-card"><h2>{state.locale === "el" ? "Πρόσφατη δραστηριότητα" : "Recent activity"}</h2><div className="activity-list">{state.attempts.slice(-6).reverse().map((a) => <div key={a.id}><span className={a.correct ? "activity-ok" : "activity-no"}><Icon name={a.correct ? "check" : "close"} size={16}/></span><div><strong>{learningPaths.find((p) => p.id === a.categoryId)?.title[state.locale]}</strong><small>{new Intl.DateTimeFormat(state.locale === "el" ? "el-GR" : "en-GB", { timeZone: "Europe/Athens", dateStyle: "medium", timeStyle: "short" }).format(new Date(a.completedAt))}</small></div><em>+{a.points} XP</em></div>)}</div></article></section>
  </main>;
}

function Settings() {
  const { state, dispatch } = useApp();
  
  return <main><div className="page-heading"><div><p className="eyebrow">{state.locale === "el" ? "ΠΡΟΣΩΠΙΚΟΣ ΧΩΡΟΣ" : "PERSONAL SPACE"}</p><h1>{state.locale === "el" ? "Ρυθμίσεις" : "Settings"}</h1></div></div><div className="settings-layout">
    <PersonalPreferences/>
    <RecoverySettings/>
    <section className="settings-card"><h2>{state.locale === "el" ? "Προσωπικά δεδομένα" : "Personal data"}</h2><p>{state.locale === "el" ? "Εξαγωγή έως 500 πρόσφατων επιβεβαιωμένων προσπαθειών σε JSON. Το πλήρες ιστορικό παραμένει στο Προφίλ." : "Export up to 500 recent confirmed attempts as JSON. The full history remains in Profile."}</p><div className="settings-actions"><Button variant="secondary" icon="download" onClick={() => exportProgress(state)}>{state.locale === "el" ? "Εξαγωγή προόδου" : "Export progress"}</Button><Button variant="ghost" disabled>{state.locale==="el"?"Η διαγραφή απαιτεί εξουσιοδότηση":"Deletion requires authorization"}</Button></div></section>
    <section className="settings-card admin-boundary"><div><h2>{state.locale === "el" ? "Διαχείριση περιεχομένου" : "Content administration"}</h2><span>{state.locale === "el" ? "Απαιτεί ξεχωριστή εξουσιοδότηση παραγωγής" : "Requires separate production authorization"}</span></div><Icon name="shield" size={28}/><p>{state.locale === "el" ? "Η πρόσβαση συμμετέχοντα δεν παρέχει διοικητικά δικαιώματα. Δεν υπάρχει client-side παράκαμψη." : "Participant access grants no administrative privileges. No client-side bypass is provided."}</p><Button disabled>{state.locale === "el" ? "Δεν είναι διαθέσιμο σε συμμετέχοντες" : "Not available to participants"}</Button></section>
    <section className="settings-card"><h2>{state.locale === "el" ? "Προφίλ συμμετέχοντα" : "Participant profile"}</h2><div className="profile-settings"><span className="avatar large">{state.profile?.displayName[0]}</span><div><strong>{state.profile?.displayName}</strong><small>{state.locale==="el"?"Προφίλ κουίζ":"Quiz profile"}</small></div><Button variant="ghost" onClick={async () => {try{await serializeEntry(async()=>{await api("logout",{});setLocal(displayKey,null);setLocal(pendingKey,null);setLocal(logoutKey,crypto.randomUUID());dispatch({type:"SET_PROFILE",profile:null});});}catch{alert(state.locale==="el"?"Η αποσύνδεση δεν επιβεβαιώθηκε. Δοκίμασε ξανά.":"Sign-out could not be confirmed. Try again.")}}}>{state.locale === "el" ? "Έξοδος" : "Sign out"}</Button></div></section>
  </div></main>;
}

function CommandPalette({ close, go }: { close: () => void; go: (route: RouteId) => void }) {
  const { state } = useApp();
  const [query, setQuery] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const dialog = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const previous = document.activeElement;
    input.current?.focus();
    return () => {
      if (previous instanceof HTMLElement && previous.isConnected && previous !== document.body) previous.focus();
      else document.querySelector<HTMLElement>(".command-trigger")?.focus();
    };
  }, []);
  const items = useMemo(() => {
    const routes = nav.map(([route, icon]) => ({ id: route, route, icon, title: copy[state.locale][route] }));
    const paths = learningPaths.map((path) => ({ id: path.id, route: "learn" as RouteId, icon: "learn", title: path.title[state.locale] }));
    const q = normalizeSearch(query);
    return [...routes, ...paths].filter((item) => normalizeSearch(item.title).includes(q)).slice(0, 8);
  }, [query, state.locale]);
  return <div className="modal-backdrop" onMouseDown={close}><div className="command-palette" ref={dialog} role="dialog" aria-modal="true" aria-label={state.locale === "el" ? "Αναζήτηση εντολών" : "Command palette"} onMouseDown={(e) => e.stopPropagation()} onKeyDown={(e) => { if (e.key !== "Tab") return; const targets = Array.from(dialog.current?.querySelectorAll<HTMLElement>("input:not([disabled]), button:not([disabled])") ?? []); if (!targets.length) return; e.preventDefault(); const index = targets.indexOf(document.activeElement as HTMLElement); const next = index < 0 ? (e.shiftKey ? targets.length - 1 : 0) : (index + (e.shiftKey ? -1 : 1) + targets.length) % targets.length; targets[next].focus(); }}><div className="palette-input"><Icon name="search"/><input ref={input} value={query} onChange={(e) => setQuery(e.target.value)} placeholder={copy[state.locale].search} aria-label={copy[state.locale].search}/><button type="button" className="palette-close" onClick={close} aria-label={state.locale === "el" ? "Κλείσιμο αναζήτησης" : "Close command palette"}><kbd>ESC</kbd></button></div><div className="palette-results"><span>{state.locale === "el" ? "ΠΡΟΤΑΣΕΙΣ" : "SUGGESTIONS"}</span>{items.map((item) => <button key={item.id} onClick={() => { go(item.route); close(); }}><Icon name={item.icon}/><strong>{item.title}</strong><Icon name="arrow" size={16}/></button>)}</div></div></div>;
}

function Application() {
  const { state,dispatch } = useApp();
  const [phase,setPhase]=useState<"loading"|"ready"|"retry">("loading");
  const [revision,setRevision]=useState(0);
  useEffect(()=>{
    // Obsolete invitation links do not establish or switch a participant session.
    const clear=()=>{if(window.location.hash.startsWith("#invite="))window.history.replaceState(null,"",window.location.pathname+window.location.search)};
    window.addEventListener("hashchange",clear);clear();return()=>window.removeEventListener("hashchange",clear);
  },[]);
  const retry=()=>{setPhase("loading");setRevision(v=>v+1)};
  useEffect(()=>{
    const signedOut=(e:StorageEvent)=>{if(e.key===logoutKey){dispatch({type:"SET_PROFILE",profile:null});setPhase("loading");setRevision(v=>v+1);}};
    window.addEventListener("storage",signedOut);return()=>window.removeEventListener("storage",signedOut);
  },[dispatch]);
  useEffect(()=>{
    let active=true;
    api<ProfileData>("me").then(async data=>{
      if(!active)return;
      if(!data?.profile?.id||!Array.isArray(data.attempts)||!Array.isArray(data.counts)||!Array.isArray(data.mastered)||!data.totals)throw new Error("Invalid profile response");
      setLocal(displayKey,data.profile.displayName);setLocal(pendingKey,null);dispatch({type:"HYDRATE",data});setPhase("ready");
    }).catch(error=>{
      if(!active)return;
      if(error instanceof ApiError&&error.status===401){dispatch({type:"SET_PROFILE",profile:null});setPhase("ready")}
      else setPhase("retry");
    });
    return()=>{active=false};
  },[dispatch,revision]);
  useEffect(()=>{
    const profileId=state.profile?.id;
    if(phase!=="ready"||!profileId)return;
    let active=true;
    const governor=optionalRefreshGovernor(()=>performance.now());
    const refresh=()=>{
      if(!active||!governor.tryStart(navigator.onLine,document.visibilityState==="visible",deviceRequestsDataSaving(navigator)))return;
      // Optional settings failure never invalidates a verified participant session.
      void api<Preferences>("v8/preferences").then(p=>{
        governor.finish(200);
        if(active)dispatch({type:"SET_PREFERENCES",profileId,preferences:p});
      }).catch(e=>governor.finish(e instanceof ApiError?e.status:undefined));
    };
    window.addEventListener("focus",refresh);window.addEventListener("online",refresh);document.addEventListener("visibilitychange",refresh);
    refresh();
    return()=>{active=false;window.removeEventListener("focus",refresh);window.removeEventListener("online",refresh);document.removeEventListener("visibilitychange",refresh)};
  },[phase,state.profile?.id,dispatch]);
  if(phase==="loading")return <main role="status" className="entry">{state.locale==="el"?"Φόρτωση συνεδρίας…":"Loading session…"}</main>;
  if(phase==="retry")return <main className="entry"><section className="entry-panel"><p role="alert">{state.locale==="el"?"Η συνεδρία δεν είναι προσωρινά διαθέσιμη. Δοκίμασε ξανά χωρίς νέα εγγραφή.":"Your session is temporarily unavailable. Retry without registering again."}</p><Button onClick={retry}>{state.locale==="el"?"Επανάληψη σύνδεσης":"Retry connection"}</Button></section></main>;
  return state.profile ? <Shell key={state.profile.id}/> : <PlayerEntry onSessionCreated={retry}/>;
}

export default function App() {
  return <AppProvider><Application/></AppProvider>;
}
