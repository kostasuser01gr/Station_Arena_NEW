// Actual activated educational UI; no screenshots, traces, prompts, answer keys or cookies in public logs.
import {pathToFileURL} from 'node:url';
const origin='https://station-arena-new.kostasfoskolakis19.workers.dev';
if(process.env.SA_LIVE_APPROVED!=='1'||process.env.SA_DEPLOYMENT_ORIGIN!==origin)throw Error('Explicit live admission required');
const {chromium,webkit}=await import(pathToFileURL(process.env.PLAYWRIGHT_MODULE).href);
const check=(x,c)=>{if(!x)throw Error(c)};
const normalized=s=>s.replace(/\s+/g,' ').trim();
const button=(p,n)=>p.getByRole('button',{name:n,exact:true});
async function nav(p,n){if(p.viewportSize().width<=760&&['Επιδόσεις','Insights'].includes(n)){await button(p,'Menu').click();await p.getByRole('navigation',{name:'Primary',exact:true}).getByRole('button',{name:n,exact:true}).click()}else{const name=p.viewportSize().width<=760?'Mobile navigation':'Primary';await p.getByRole('navigation',{name,exact:true}).getByRole('button',{name:n,exact:!['Αρένα','Arena'].includes(n)}).click()}}
const profile=async p=>p.evaluate(async()=>{const r=await fetch('/api/me',{cache:'no-store'});if(!r.ok)throw Error('profile');return await r.json()});
const noOverflow=async p=>check(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'horizontal_overflow');
async function enter(p,name){await p.goto(origin);await p.locator('#player-name').waitFor();check(await p.locator('.entry-form input').count()===1,'first_name_field');await p.locator('#player-name').fill(name);await p.locator('#player-name').press('Enter');await p.locator('.app-shell').waitFor();const c=(await p.context().cookies()).find(x=>x.name==='__Host-sa_new_session');check(c?.httpOnly&&c.secure&&c.sameSite==='Strict','secure_cookie');check(!await p.evaluate(s=>JSON.stringify({...localStorage,...sessionStorage}).includes(s),c.value),'credential_storage')}
async function select(p,q,key){const ids=q.options.map(o=>o.id),chosen=key===undefined?(q.kind==='sequence'?ids:q.kind==='multiple'?[ids[0]]:ids[0]):key;const set=Array.isArray(chosen)?chosen:[chosen];for(const id of set){const b=p.locator('.answers button').nth(ids.indexOf(id));await b.focus();await b.press('Space');check(await b.getAttribute('aria-pressed')==='true','keyboard_selection')}return chosen}
async function nextQuestion(p,start){const response=p.waitForResponse(r=>r.url().endsWith('/api/practice/new')&&r.request().method()==='POST');await button(p,start).click();const r=await response;check(r.ok(),'practice_status');const d=await r.json();check(/^om-\d+$/.test(d.question.id),'actual_educational_question');return d.question}
async function submitPractice(p,name){const response=p.waitForResponse(r=>r.url().endsWith('/api/practice/answer')&&r.request().method()==='POST');await button(p,name).click();const r=await response;check(r.ok(),'practice_answer_status');const d=await r.json();await p.locator('.explanation').waitFor();return d}
for(const [name,engine,locale,width] of [['chromium',chromium,'el',1440],['webkit',webkit,'en',375]]){
 let browser,ctx,guest,stage='bootstrap';const errors=[];const connections=[];let polling=0,review=false;
 try{
  browser=await engine.launch({headless:true});ctx=await browser.newContext({viewport:{width,height:width===375?812:900},reducedMotion:'reduce'});guest=await browser.newContext({viewport:{width:width===375?1440:375,height:900},reducedMotion:'reduce'});
  const p=await ctx.newPage(),q=await guest.newPage();for(const page of [p,q]){page.setDefaultTimeout(20000);page.on('pageerror',()=>errors.push(1));page.on('websocket',ws=>{if(ws.url().includes('/events'))connections.push(1)})}
  await enter(p,'SAEduV5Check20261206Browser'+name+'Host');await enter(q,'SAEduV5Check20261206Browser'+name+'Guest');
  if(locale==='en'){await p.locator('.avatar').first().click();await button(p,'English').click();await p.getByRole('heading',{name:'Settings',exact:true}).waitFor();}
  const el=locale==='el',t=(a,b)=>el?a:b,initial=await profile(p);check(initial.counts.length===12&&initial.counts.reduce((n,x)=>n+x.n,0)===196,'educational_profile_counts');
  stage='campaign_and_solo';
  await nav(p,t('Μάθηση','Learn'));check(await p.locator('.path-card').count()===12,'twelve_paths');check((await p.getByTestId('campaign-summary').innerText()).includes('/12'),'campaign_available');await noOverflow(p);
  const card=p.locator('.path-card').filter({has:p.getByTestId('campaign-reservations')});await card.getByRole('button',{name:t('Άνοιγμα διαδρομής','Open path'),exact:true}).click();
  check(await p.locator('#category').inputValue()==='reservations','category_challenge');
  let first=await nextQuestion(p,t('Έναρξη','Start'));check(normalized(await p.locator('.question-card h1').innerText())===normalized(first.prompt[locale]),'localized_question');
  await select(p,first);let feedback=await submitPractice(p,t('Επιβεβαίωση','Submit'));check((await p.locator('.explanation').innerText()).includes(String(feedback.attempt.points)+' XP'),'authoritative_ui_xp');await noOverflow(p);
  // A correct first guess is allowed; continue bounded sampling to obtain an actual mistake.
  for(let n=1;feedback.attempt.correct&&n<5;n++){first=await nextQuestion(p,t('Συνέχεια','Continue'));await select(p,first);feedback=await submitPractice(p,t('Επιβεβαίωση','Submit'))}
  if(!feedback.attempt.correct){const key=first.kind?feedback.correctOptionIds:feedback.correctOptionId;await nav(p,t('Επιδόσεις','Insights'));await button(p,t('Επανάληψη λαθών','Review mistakes')).click();check(await p.locator('#practice-mode').inputValue()==='review','review_mode');const missed=await nextQuestion(p,t('Έναρξη','Start'));check(missed.id===first.id,'same_mistake');await select(p,missed,key);const corrected=await submitPractice(p,t('Επιβεβαίωση','Submit'));check(corrected.attempt.correct,'review_correct');review=true}
  const before=await profile(p);check(before.totals.attempts>=1&&before.totals.correct>=1&&before.mastered.length>=1,'mastery_persisted');
  stage='exam';
  await nav(p,t('Εξάσκηση','Practice'));await p.locator('.segmented').getByRole('button',{name:t('Εξέταση','Exam'),exact:true}).click();
  let pending=p.waitForResponse(r=>r.url().endsWith('/api/exams/start')&&r.request().method()==='POST');await button(p,t('Έναρξη / συνέχιση εξέτασης','Start / resume exam')).click();let ex=await (await pending).json();
  for(let i=1;i<=5;i++){await p.locator('.question-card .eyebrow').filter({hasText:new RegExp('^'+i+'/5$')}).waitFor();check(normalized(await p.locator('.question-card h1').innerText())===normalized(ex.question.prompt[locale]),'exam_localized_question');await select(p,ex.question);pending=p.waitForResponse(r=>r.url().endsWith('/answer')&&r.url().includes('/api/exams/')&&r.request().method()==='POST');await button(p,t('Υποβολή','Submit')).click();ex=await (await pending).json()}
  await p.getByRole('heading',{name:t('Αποτέλεσμα εξέτασης','Exam result')}).waitFor();check(ex.status==='finished'&&ex.total===5&&(await p.locator('.completion-card').innerText()).includes(String(ex.correct)+'/5'),'exam_results');await noOverflow(p);
  const after=await profile(p);check(after.totals.attempts===before.totals.attempts+5&&after.totals.xp===before.totals.xp+ex.points,'exam_profile_totals');
  stage='analytics_achievements_and_reload';
  await nav(p,t('Αρχική','Home'));check((await p.getByTestId('first-correct').innerText()).includes(t('Κατακτήθηκε','Earned')),'achievement');
  await nav(p,t('Επιδόσεις','Insights'));await p.getByTestId('average-response-time').waitFor();check(/\d+[,.]\d s/.test(await p.getByTestId('average-response-time').innerText()),'response_analytics');
  await p.reload();await p.locator('.app-shell').waitFor();const recovered=await profile(p);check(recovered.profile.id===after.profile.id&&JSON.stringify(recovered.totals)===JSON.stringify(after.totals),'reload_history');await noOverflow(p);
  stage='browser_realtime';
  await nav(p,t('Αρένα','Arena'));await nav(q,'Αρένα');await button(p,t('Νέο δωμάτιο','Create room')).click();await p.locator('.room-code').waitFor();const id=(await p.locator('.room-code').innerText()).trim();
  await p.getByRole('status').filter({hasText:t('Ζωντανός συγχρονισμός','Live synchronization')}).waitFor();
  await q.locator('#room-code').fill(id);await button(q,'Συμμετοχή / επανασύνδεση').click();await q.getByRole('status').filter({hasText:'Ζωντανός συγχρονισμός'}).waitFor();
  await p.locator('.player-list').getByText('SAEduV5Check20261206Browser'+name+'Guest',{exact:true}).waitFor();
  for(const page of [p,q])page.on('request',r=>{if(r.method()==='GET'&&new URL(r.url()).pathname==='/api/rooms/'+id)polling++});
  await p.waitForTimeout(6000);check(polling===0,'healthy_polling');
  // Obtain the public snapshot only on transition; no hidden answer keys are read.
  const snapshot=async page=>page.evaluate(async id=>await (await fetch('/api/rooms/'+id,{cache:'no-store'})).json(),id);
  await button(p,t('Έναρξη','Start')).click();await Promise.all([p.locator('.answers').waitFor(),q.locator('.answers').waitFor()]);
  const views=await Promise.all([snapshot(p),snapshot(q)]);await select(p,views[0].question);await select(q,views[1].question);
  await Promise.all([button(p,t('Υποβολή','Submit')).click(),button(q,'Υποβολή').click()]);await Promise.all([button(p,t('Καταχωρήθηκε','Submitted')).waitFor(),button(q,'Καταχωρήθηκε').waitFor()]);
  await guest.setOffline(true);await q.getByRole('status').filter({hasText:'Ανάκτηση συγχρονισμού'}).waitFor();await button(p,t('Επόμενος γύρος','Next round')).click();await p.locator('.question-card .eyebrow').filter({hasText:'ROUND 2/5'}).waitFor();await guest.setOffline(false);await q.locator('.question-card .eyebrow').filter({hasText:'ROUND 2/5'}).waitFor({timeout:30000});await q.getByRole('status').filter({hasText:'Ζωντανός συγχρονισμός'}).waitFor();check(connections.length>=3&&errors.length===0,'browser_reconnect_or_error');await noOverflow(p);await noOverflow(q);
  console.log(JSON.stringify({result:'PASS',scenario:'live_educational_browser',browser:name,locale,viewport:width,campaign:'PASS',categoryChallenge:'PASS',solo:'PASS',mistakeReview:review?'PASS':'NO_MISTAKE_IN_BOUNDED_SAMPLE',exam:'PASS',xpMasteryAchievements:'PASS',analytics:'PASS',reloadHistory:'PASS',keyboardSelection:'PASS',healthyPollingGets:0,reconnect:'PASS',pageErrors:errors.length,overflow:false,production:true}));
 }catch(e){console.error(JSON.stringify({result:'FAIL',scenario:'live_educational_browser',browser:name,stage,code:/^[a-zA-Z0-9_]+$/.test(String(e.message))?String(e.message):'sanitized_browser_failure'}));process.exitCode=1}
 finally{for(const c of [ctx,guest])if(c){await c.request.post(origin+'/api/logout',{headers:{Origin:origin},data:{},timeout:8000}).catch(()=>{});await c.close().catch(()=>{})}await browser?.close().catch(()=>{})}
}
