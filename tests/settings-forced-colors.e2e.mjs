import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {extname,resolve,sep} from 'node:path';
import {pathToFileURL} from 'node:url';

// Browser-only regression against real built UI, with synthetic JSON and no remote requests.
// PLAYWRIGHT_MODULE=/absolute/path/index.mjs SA_A11Y_DIST=dist node tests/settings-forced-colors.e2e.mjs
const {chromium}=await import(pathToFileURL(process.env.PLAYWRIGHT_MODULE).href);
const dist=resolve(process.env.SA_A11Y_DIST??'dist');
const origin='https://station-arena.synthetic.test';
const mime={'.html':'text/html; charset=utf-8','.css':'text/css; charset=utf-8','.js':'application/javascript; charset=utf-8','.webmanifest':'application/manifest+json'};
const labels={
 el:{settings:'Ρυθμίσεις προφίλ',data:'Προσωπικά δεδομένα',language:'Γλώσσα',recovery:'Δημιουργία / αντικατάσταση',export:'Εξαγωγή προόδου'},
 en:{settings:'Profile settings',data:'Personal data',language:'Language',recovery:'Create / replace code',export:'Export progress'}
};
const args=process.env.SA_CHROMIUM_PATH?{executablePath:process.env.SA_CHROMIUM_PATH,args:['--no-sandbox','--disable-dev-shm-usage']}:{};
const browser=await chromium.launch(args);
try{
 for(const locale of ['el','en'])for(const colorScheme of ['light','dark'])for(const width of [375,1280]){
  const context=await browser.newContext({forcedColors:'active',colorScheme,viewport:{width,height:900},serviceWorkers:'block'});
  try{
   await context.route('**/*',async route=>{
    const url=new URL(route.request().url());
    if(url.origin!==origin)return route.abort();
    if(url.pathname==='/api/me')return route.fulfill({json:{profile:{id:'synthetic-settings-profile',displayName:'Synthetic',createdAt:'2026-01-01'},attempts:[],counts:[],mastered:[],totals:{attempts:0,correct:0,xp:0}}});
    if(url.pathname==='/api/v8/preferences')return route.fulfill({json:{locale,theme:colorScheme,revision:0,avatar:'mint',dailyGoal:5,shareContributions:false}});
    if(url.pathname.startsWith('/api/'))return route.fulfill({status:404,json:{error:'No fixture operation'}});
    const p=resolve(dist,'.'+(url.pathname==='/'?'/index.html':url.pathname));
    assert.ok(p.startsWith(dist+sep));
    let body;
    try{body=await readFile(p)}catch(error){if(error.code!=='ENOENT')throw error;return route.fulfill({status:404,body:''});}
    return route.fulfill({body,contentType:mime[extname(p)]??'application/octet-stream'});
   });
   const page=await context.newPage(),text=labels[locale],faults=[];
   page.on('pageerror',error=>faults.push(error.message));
   await page.goto(origin);
   await page.getByRole('button',{name:text.settings,exact:true}).click();
   await page.getByRole('heading',{name:text.data,exact:true}).waitFor();
   await page.getByRole('combobox',{name:text.language,exact:true}).waitFor();
   const settings=page.locator('.settings-layout');
   const sampled=await settings.evaluate(root=>{
    // The computed foreground is the UA-adjusted value. Compose every ancestor layer
    // bottom-up, including the transparent RGB values returned in forced colors.
    const C=v=>{if(!/^rgba?\(/.test(v))throw Error('Unexpected computed RGB '+v);const channels=v.match(/[\d.]+/g).map(Number);return [...channels.slice(0,3),channels[3]??1]};
    const mix=(fg,bg)=>fg.slice(0,3).map((x,i)=>x*fg[3]+bg[i]*(1-fg[3]));
    const background=el=>{const colors=[];for(let x=el;x;x=x.parentElement){const c=C(getComputedStyle(x).backgroundColor);colors.push(c);if(c[3]===1)return colors.reverse().reduce((bg,fg)=>mix(fg,bg),[0,0,0]);}throw Error('No opaque computed backdrop');};
    const lum=rgb=>rgb.map(x=>(x/=255)<=0.04045?x/12.92:((x+0.055)/1.055)**2.4).reduce((a,c,i)=>a+c*[.2126,.7152,.0722][i],0);
    const contrast=(a,b)=>{const x=lum(a),y=lum(b);return (Math.max(x,y)+.05)/(Math.min(x,y)+.05);};
    const measure=el=>{const bg=background(el);return contrast(mix(C(getComputedStyle(el).color),bg),bg);};
    window.__measureSyntheticSettingsFocus=el=>{const style=getComputedStyle(el),bg=background(el.parentElement);return {active:el===document.activeElement&&el.matches(':focus-visible'),outline:style.outlineStyle,width:parseFloat(style.outlineWidth),ratio:contrast(mix(C(style.outlineColor),bg),bg)};};
    return {active:matchMedia('(forced-colors:active)').matches,dark:matchMedia('(prefers-color-scheme:dark)').matches,headings:[...root.querySelectorAll('h2')].map(measure),paragraphs:[...root.querySelectorAll('.settings-card >p')].map(measure)};
   });
   assert.equal(sampled.active,true);
   assert.equal(sampled.dark,colorScheme==='dark');
   assert.equal(sampled.headings.length,5);
   // Recovery status is an additional visible paragraph and must meet the same contrast threshold.
   assert.equal(await settings.locator('.recovery-panel > p[role="status"]').count(),1);
   assert.equal(sampled.paragraphs.length,5);
   assert.ok([...sampled.headings,...sampled.paragraphs].every(value=>value>=4.5),JSON.stringify(sampled));
   const observed={};
   for(let i=0;i<36&&Object.keys(observed).length<2;i++){
    await page.keyboard.press('Tab');
    const result=await page.evaluate(({exportLabel,recoveryLabel})=>{
     const el=document.activeElement;
     if(el?.tagName!=='BUTTON'||!el.closest('.settings-layout'))return null;
     const name=el.textContent.trim();
     if(name!==exportLabel&&name!==recoveryLabel)return null;
     return {name,...window.__measureSyntheticSettingsFocus(el)};
    },{exportLabel:text.export,recoveryLabel:text.recovery});
    if(result)observed[result.name]=result;
   }
   for(const name of [text.export,text.recovery]){
    const f=observed[name];
    assert.ok(f?.active&&f.outline==='solid'&&f.width>=2&&f.ratio>=3,JSON.stringify({name,observed}));
   }
   assert.deepEqual(faults,[]);
   console.log(JSON.stringify({result:'PASS',scenario:'settings-forced-colors',locale,colorScheme,width,headingMin:Math.min(...sampled.headings),paragraphMin:Math.min(...sampled.paragraphs),keyboardOutlineMin:Math.min(...Object.values(observed).map(v=>v.ratio)),production:false,nativeAT:false}));
  }finally{await context.close();}
 }
}finally{await browser.close();}
