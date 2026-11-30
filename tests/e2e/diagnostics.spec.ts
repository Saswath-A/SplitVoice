import {executeConfirmed} from '../../apps/proxy/src/prototype.js';
import {test,expect,type Page} from '../../apps/web/tests/playwright.js';
import {readFile} from 'node:fs/promises';
test.use({actionTimeout:30000});
const initial={intent:{provider:'groq',model:'',format:'json',timeoutMs:20000},fallback:null,stt:{enabled:false,model:'saaras:v4',language:'en-IN',autoDetect:true,mode:'codemix'},previewFirst:true,instantLimit:'1000',selfName:'You',groupAliases:{}};
async function mockApi(page:Page){
 let config=structuredClone(initial),stt=0,intents=0;const savedKeys:Record<string,string>={};let rejection='';
 await page.route('**/api/**',async route=>{
  const path=new URL(route.request().url()).pathname,credentials=()=>Object.fromEntries(Object.keys(savedKeys).map(k=>[k,true]));
  if(path==='/api/execute')return route.fulfill({json:executeConfirmed(route.request().postDataJSON())});
  if(path==='/api/health')return route.fulfill({json:{ok:true,service:'splitvoice-local-proxy',protocolVersion:1}});
  if(path==='/api/session')return route.fulfill({json:{csrf:'safe-csrf',config,credentials:credentials()}});
  if(path==='/api/config'){
   const data=route.request().postDataJSON() as {config:typeof initial;section?:string;keys:Record<string,string>};
   config=data.section==='speech'?{...config,stt:data.config.stt}:data.section==='intent'?{...config,intent:data.config.intent,fallback:data.config.fallback}:data.config;
   Object.assign(savedKeys,data.keys);return route.fulfill({json:{config,credentials:credentials(),credentialSources:Object.fromEntries(Object.keys(savedKeys).map(k=>[k,'session']))}});
  }
  if(path==='/api/stt'){stt++;return route.fulfill({json:{transcript:'I paid 1200 for dinner',language:'en-IN',latencyMs:21}});}
  if(path==='/api/intent'){
   intents++;if(rejection)return route.fulfill({status:rejection==='quota-exhausted'?429:401,json:{error:{code:rejection,diagnostic:{requestId:'diagnostic-safe-id',stage:'intent',provider:'groq',model:'test-model',upstreamStatus:rejection==='quota-exhausted'?429:401,latencyMs:22}}}});
   return route.fulfill({json:{raw:{schemaVersion:1,actions:[{id:'a',dependsOn:[],action:{action:'CREATE_EXPENSE',params:{title:'dinner',payers:[{member:'SELF',amount:'1200'}],split:'equal'}}}],missingFields:[],requiresClarification:false,clarification:null},provider:'groq',model:'test-model',latencyMs:18}});
  }
  if(path==='/api/test')return route.fulfill({json:{ok:true,latencyMs:17}});
  return route.fulfill({status:404,json:{error:{code:'not-found'}}});
 });
 return {stt:()=>stt,intents:()=>intents,keys:savedKeys,reject:(code:string)=>{rejection=code;}};
}
async function group(page:Page){
 await page.goto('/');await page.getByLabel('Group name',{exact:true}).fill('Diagnostics friends');await page.getByRole('button',{name:'Create group',exact:true}).click();
 for(const name of ['You','Rahul','Arun']){await page.getByLabel('Member name',{exact:true}).fill(name);await page.getByRole('button',{name:'Add member',exact:true}).click();await expect(page.locator('.members li').filter({hasText:name})).toBeVisible();}
 await page.getByRole('button',{name:'AI and Voice settings',exact:true}).click();
}
async function setup(page:Page){
 await page.getByLabel('Enable Sarvam microphone input',{exact:true}).check();await page.getByLabel('Sarvam API key (session only)',{exact:true}).fill('  fake-speech-key  ');await page.getByRole('button',{name:'Save speech settings',exact:true}).click();await expect(page.getByRole('status').filter({hasText:'Speech settings saved.'})).toBeVisible();
 await page.getByLabel('Model ID',{exact:true}).fill('test-model');await page.getByLabel('groq API key (session only)',{exact:true}).fill('  fake-intent-key  ');await page.getByRole('button',{name:'Save intent settings',exact:true}).click();await expect(page.getByRole('status').filter({hasText:'Intent settings saved.'})).toBeVisible();
}
async function eventCount(page:Page){return page.evaluate(async()=>{const db=await new Promise<IDBDatabase>((resolve,reject)=>{const r=indexedDB.open('splitvoice');r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);});try{return await new Promise<number>((resolve,reject)=>{const r=db.transaction('events').objectStore('events').count();r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);});}finally{db.close();}});}
test.beforeEach(async({page})=>{
 page.on('dialog',dialog=>dialog.accept());
 await page.addInitScript(()=>{
  Object.defineProperty(navigator.storage,'persist',{value:async()=>true,configurable:true});
  let stops=0;Object.defineProperty(window,'micStops',{get:()=>stops});
  Object.defineProperty(navigator,'mediaDevices',{configurable:true,value:{getUserMedia:async()=>({getTracks:()=>[{stop:()=>stops++}]})}});
  class Recorder {static isTypeSupported(){return true;}state='inactive';mimeType='audio/wav';ondataavailable:((e:{data:Blob})=>void)|null=null;onstop:(()=>void)|null=null;start(){this.state='recording';}stop(){this.state='inactive';this.ondataavailable?.({data:new Blob(['audio-fixture'],{type:'audio/wav'})});queueMicrotask(()=>this.onstop?.());}}
  Object.defineProperty(window,'MediaRecorder',{value:Recorder});
 });
});
test('explicit transcription, classification and dry-run review hand off to the confirmed ledger',async({page},info)=>{
 const api=await mockApi(page);await group(page);await setup(page);expect(api.keys.sarvam).toBe('fake-speech-key');expect(api.keys.groq).toBe('fake-intent-key');
 await expect(page.getByLabel('Sarvam API key (session only)',{exact:true})).toHaveValue('');await expect(page.getByLabel('groq API key (session only)',{exact:true})).toHaveValue('');
 await page.screenshot({path:info.outputPath('diagnostics-connect.png'),fullPage:true});
 const viewport=page.viewportSize()!;await page.setViewportSize({width:1280,height:900});expect(await page.locator('.app-studio').evaluate(el=>el.getBoundingClientRect().width)).toBeGreaterThan(1000);await page.screenshot({path:info.outputPath('diagnostics-desktop.png'),fullPage:true});await page.setViewportSize(viewport);
 await page.getByRole('button',{name:'Continue to transcription',exact:true}).click();await page.getByText('Or transcribe a short clip',{exact:true}).click();await page.getByRole('button',{name:'Record command',exact:true}).click();await expect(page.getByRole('button',{name:'Stop recording',exact:true})).toBeVisible();await page.getByRole('button',{name:'Stop recording',exact:true}).click();await expect(page.getByText('Recorded clip',{exact:false})).toBeVisible();expect(api.stt()).toBe(0);expect(api.intents()).toBe(0);
 expect(await page.evaluate(()=>(window as unknown as {micStops:number}).micStops)).toBeGreaterThan(0);
 await page.getByRole('button',{name:'Transcribe audio',exact:true}).click();await expect(page.getByRole('textbox',{name:'Recognized transcript',exact:true})).toHaveValue('I paid 1200 for dinner');expect(api.stt()).toBe(1);expect(api.intents()).toBe(0);await expect(page.locator('.studio-checklist')).toContainText('Sarvam: Succeeded');await page.screenshot({path:info.outputPath('diagnostics-transcript.png'),fullPage:true});
 await page.getByRole('button',{name:'Continue to classification',exact:true}).click();const before=await eventCount(page);await page.getByRole('button',{name:'Classify transcript',exact:true}).click();await expect(page.getByTestId('studio-intent')).toContainText('Structured response validated');expect(api.intents()).toBe(1);await expect(page.locator('.studio-checklist dd').nth(2)).toContainText('Succeeded');expect(await eventCount(page)).toBe(before);await page.screenshot({path:info.outputPath('diagnostics-intent.png'),fullPage:true});
 await page.getByRole('button',{name:'Validate and preview',exact:true}).click();await expect(page.getByTestId('studio-preview')).toContainText('400.00');expect(await eventCount(page)).toBe(before);await page.screenshot({path:info.outputPath('diagnostics-preview.png'),fullPage:true});
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
 const banned=await page.locator('.voice-studio *').evaluateAll(elements=>elements.some(el=>{const s=getComputedStyle(el);return /gradient/.test(s.backgroundImage)||s.backdropFilter!=='none'||s.boxShadow!=='none';}));expect(banned).toBe(false);
 for(const button of await page.getByRole('button').all()){if(await button.isVisible())expect((await button.boundingBox())!.height).toBeGreaterThanOrEqual(48);}
 await page.getByRole('button',{name:'Continue in ledger',exact:true}).click();await expect(page.getByRole('button',{name:'Confirm action',exact:true})).toBeVisible();expect(api.intents()).toBe(1);expect(await eventCount(page)).toBe(before);await page.getByRole('button',{name:'Confirm action',exact:true}).click();await expect(page.getByTestId('balance-row').filter({hasText:'You'})).toContainText('+800.00');
});
test('account failures show the exact stage and safe report; typed input never calls STT',async({page},info)=>{
 const api=await mockApi(page);await group(page);await setup(page);await page.getByRole('button',{name:'Type a transcript instead',exact:true}).click();await page.getByLabel('Transcript to classify',{exact:true}).fill('I paid 1200 for dinner');api.reject('quota-exhausted');await page.getByRole('button',{name:'Classify transcript',exact:true}).click();await expect(page.getByRole('alert')).toContainText('quota or billing limit');await expect(page.getByRole('alert')).toContainText('diagnostic-safe-id');await expect(page.getByRole('alert')).toContainText('429');expect(api.stt()).toBe(0);await page.screenshot({path:info.outputPath('diagnostics-quota-error.png'),fullPage:true});
 const download=page.waitForEvent('download');await page.getByRole('button',{name:'Download diagnostic report',exact:true}).click();const path=info.outputPath('diagnostics.json');await(await download).saveAs(path);const report=await readFile(path,'utf8');expect(report).toContain('quota-exhausted');for(const secret of ['fake-speech-key','fake-intent-key','I paid 1200 for dinner','safe-csrf'])expect(report).not.toContain(secret);
 api.reject('invalid-credentials');await page.getByRole('button',{name:'Classify transcript',exact:true}).click();await expect(page.getByRole('alert')).toContainText('provider rejected this API key');await expect(page.getByRole('alert')).toContainText('401');expect(await eventCount(page)).toBe(4);
});
test('speech can be configured while a custom intent endpoint is unfinished; missing steps stay blocked',async({page})=>{
 const api=await mockApi(page);await group(page);await page.getByRole('combobox',{name:'Provider',exact:true}).selectOption('custom');await page.getByLabel('Enable Sarvam microphone input',{exact:true}).check();await page.getByLabel('Sarvam API key (session only)',{exact:true}).fill('fake-speech-key');await page.getByRole('button',{name:'Save speech settings',exact:true}).click();await expect(page.getByRole('status').filter({hasText:'Speech settings saved.'})).toBeVisible();expect(api.keys.sarvam).toBe('fake-speech-key');
 await page.getByRole('button',{name:'Continue to transcription',exact:true}).click();await page.getByText('Or transcribe a short clip',{exact:true}).click();await expect(page.getByRole('button',{name:'Transcribe audio',exact:true})).toBeDisabled();await expect(page.getByRole('button',{name:'Continue to classification',exact:true})).toBeDisabled();await page.getByRole('button',{name:'Type a transcript instead',exact:true}).click();await expect(page.getByRole('button',{name:'Classify transcript',exact:true})).toBeDisabled();expect(api.intents()).toBe(0);expect(api.stt()).toBe(0);
});
