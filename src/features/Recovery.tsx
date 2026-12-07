import {useState} from "react";
import {useApp} from "../app/AppContext";
import {Button} from "../components/Ui";
import {api} from "../services/api";

export function RecoveryEntry({onSessionCreated}:{onSessionCreated:()=>void}){
 const {state}=useApp(),el=state.locale==="el";
 const [code,setCode]=useState(""),[busy,setBusy]=useState(false),[error,setError]=useState("");
 async function exchange(e:React.FormEvent){e.preventDefault();if(busy)return;setBusy(true);setError("");try{await api("recovery/exchange",{code:code.trim()});setCode("");onSessionCreated()}catch{setError(el?"Η ανάκτηση απέτυχε. Έλεγξε τον κωδικό ή δοκίμασε αργότερα.":"Recovery failed. Check the code or try again later.")}finally{setBusy(false)}}
 return <details className="recovery-panel"><summary>{el?"Ανάκτηση υπάρχοντος προφίλ (προαιρετικό)":"Recover an existing profile (optional)"}</summary><p id="recovery-context">{el?"Χρησιμοποίησε αυτή την επιλογή μόνο αν έχεις ήδη προφίλ και έχεις χάσει την πρόσβαση σε αυτό.":"Use this option only if you already have a profile and have lost access to it."}</p><form onSubmit={exchange}><label htmlFor="recovery-code">{el?"Μυστικός κωδικός ανάκτησης":"Secret recovery code"}</label><input id="recovery-code" aria-describedby="recovery-context" type="password" autoComplete="off" spellCheck={false} autoCapitalize="none" maxLength={64} value={code} onChange={e=>setCode(e.target.value)}/><Button type="submit" disabled={busy||! /^[a-f0-9]{64}$/.test(code.trim())}>{el?"Ανάκτηση":"Recover"}</Button>{error&&<p role="alert">{error}</p>}</form></details>
}

export function RecoverySettings(){
 const {state}=useApp(),el=state.locale==="el";
 const [code,setCode]=useState(""),[busy,setBusy]=useState(false),[message,setMessage]=useState("");
 async function change(issue:boolean){if(busy)return;setBusy(true);setMessage("");setCode("");try{if(issue){const r=await api<{code:string}>("recovery/issue",{});setCode(r.code)}else{await api("recovery/revoke",{});setMessage(el?"Ο κωδικός ανακλήθηκε.":"Recovery code revoked.")}}catch{setMessage(el?"Η ενέργεια απέτυχε. Δοκίμασε ξανά.":"Operation failed. Retry.")}finally{setBusy(false)}}
 return <section className="settings-card recovery-panel"><h2>{el?"Ανάκτηση προόδου (προαιρετικό)":"Progress recovery (optional)"}</h2><p>{el?"Προαιρετικός κωδικός μίας χρήσης. Κράτησέ τον ιδιωτικό. Νέος κωδικός ακυρώνει τον προηγούμενο. Η ανάκτηση δεν αποσυνδέει άλλες ενεργές συσκευές. Χωρίς συνεδρία ή κωδικό, η ανάκτηση δεν είναι δυνατή.":"Optional single-use code. Keep it private. A new code invalidates the previous one. Recovery does not sign out other active devices. Without a session or code, recovery is unavailable."}</p><div className="settings-actions"><Button disabled={busy} onClick={()=>void change(true)}>{el?"Δημιουργία / αντικατάσταση":"Create / replace code"}</Button><Button disabled={busy} variant="ghost" onClick={()=>void change(false)}>{el?"Ανάκληση":"Revoke"}</Button></div>{code&&<div><label htmlFor="issued-recovery">{el?"Αποθήκευσε τώρα — εμφανίζεται μόνο μία φορά":"Save now — shown only once"}</label><input id="issued-recovery" readOnly value={code} autoComplete="off" spellCheck={false}/><Button variant="secondary" onClick={async()=>{try{await navigator.clipboard.writeText(code);setMessage(el?"Αντιγράφηκε.":"Copied.")}catch{setMessage(el?"Αντέγραψε τον κωδικό χειροκίνητα.":"Copy the code manually.")}}}>{el?"Αντιγραφή":"Copy"}</Button><Button variant="ghost" onClick={()=>setCode("")}>{el?"Απόκρυψη":"Hide"}</Button></div>}{message&&<p role="status">{message}</p>}</section>
}
