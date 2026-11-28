import {executeConfirmed} from '../../apps/proxy/src/prototype.js';
import {test,expect,type Page} from '../../apps/web/tests/playwright.js';
import {readFile} from 'node:fs/promises';
const initial={intent:{provider:'groq',model:'',format:'json',timeoutMs:20000},fallback:null,stt:{enabled:false,model:'saaras:v4',language:'en-IN',autoDetect:true,mode:'codemix'},previewFirst:true,instantLimit:'1000',selfName:'You',groupAliases:{}};
const plan=(actions:unknown[])=>({schemaVersion:1,actions,missingFields:[],requiresClarification:false,clarification:null});
const step=(a:string,p:unknown,id='action-1',extra={})=>({id,dependsOn:[],action:{action:a,params:p},...extra});
async function mockProxy(page:Page){
 let config=structuredClone(initial),keys:Record<string,boolean>={};let calls=0,sttCalls=0;
 await page.route('**/api/**',async route=>{
  const path=new URL(route.request().url()).pathname,body=route.request().postDataJSON?.bind(route.request());
  if(path==='/api/execute')return route.fulfill({json:executeConfirmed(route.request().postDataJSON())});
  if(path==='/api/health')return route.fulfill({json:{ok:true,service:'splitvoice-local-proxy',protocolVersion:1}});
  if(path==='/api/session')return route.fulfill({json:{csrf:'test-csrf',config,credentials:keys}});
  if(path==='/api/config'){const input=body!() as {config:typeof config;keys:Record<string,string>};config=input.config;keys=Object.fromEntries(Object.keys(input.keys??{}).map(k=>[k,true]));return route.fulfill({json:{credentials:keys}});}
  if(path==='/api/stt'){sttCalls++;return route.fulfill({json:{transcript:'நான் dinner க்கு 1200 paid',language:'ta-IN',latencyMs:22}});}
  if(path==='/api/intent'||path==='/api/interpret'){
   calls++;const input=body!() as {transcript:string};let raw:unknown;
   if(input.transcript.includes('Goa trip'))raw=plan([step('CREATE_GROUP',{name:'Goa trip'},'g'),step('ADD_MEMBERS',{names:['SELF','Arun','Ravi']},'m',{dependsOn:['g'],group:{ref:'g',entity:'group'}}),step('CREATE_EXPENSE',{title:'hotel',payers:[{member:'SELF',amount:'3000'}],split:'equal'},'e',{dependsOn:['g','m'],group:{ref:'g',entity:'group'}})]);
   else if(input.transcript.includes('Change dinner'))raw=plan([step('UPDATE_EXPENSE',{expense:'dinner',changes:{total:'1500'}})]);
   else if(input.transcript.includes('Ravi paid me'))raw=plan([step('RECORD_SETTLEMENT',{from:'Ravi',to:'SELF',amount:'200'})]);
   else if(input.transcript.includes('How much'))raw=plan([step('GET_MY_BALANCE',{})]);
   else if(input.transcript.includes('Arun paid'))raw=plan([step('CREATE_EXPENSE',{title:'taxi',payers:[{member:'Arun',amount:'900'}],split:'equal'})]);
   else if(input.transcript.includes('broken'))raw={sql:'DROP TABLE'};
   else raw=plan([step('CREATE_EXPENSE',{title:'dinner',payers:[{member:'SELF',amount:'1200'}],split:'equal'})]);
   return route.fulfill({json:{raw,normalizedInstruction:input.transcript,provider:'groq',model:'mock-browser-provider',latencyMs:15,usage:{inputTokens:12,outputTokens:8}}});
  }
  return route.fulfill({status:404,json:{error:{code:'not-found'}}});
 });
 return {calls:()=>calls,sttCalls:()=>sttCalls};
}
async function configure(page:Page){
 await page.getByRole('button',{name:'AI and Voice settings',exact:true}).click();
 await page.getByLabel('Model ID',{exact:true}).fill('mock-browser-provider');
 await page.getByLabel('Your name for new voice-created groups',{exact:true}).fill('You');
 await page.getByLabel('Enable Sarvam microphone input',{exact:true}).check();
 await page.getByLabel('groq API key (session only)',{exact:true}).fill('fake-browser-secret');
 await page.getByRole('button',{name:'Save AI settings',exact:true}).click();
 await expect(page.getByRole('status').filter({hasText:'Settings saved.'})).toBeVisible();
 await expect(page.getByLabel('groq API key (session only)',{exact:true})).toHaveValue('');
}
async function command(page:Page,text:string){if(!await page.getByTestId('command-input').isVisible())await page.getByRole('button',{name:'Groups',exact:true}).click();await page.getByTestId('command-input').fill(text);await page.getByRole('button',{name:'Review command',exact:true}).click();}
async function createFriends(page:Page){
 await page.getByRole('button',{name:'Groups',exact:true}).click();await page.getByLabel('Group name',{exact:true}).fill('Voice friends');await page.getByRole('button',{name:'Create group',exact:true}).click();
 for(const name of ['You','Arun','Ravi']){await page.getByLabel('Member name',{exact:true}).fill(name);await page.getByRole('button',{name:'Add member',exact:true}).click();await expect(page.locator('.members li').filter({hasText:name})).toBeVisible();}
}
test.beforeEach(async({page})=>{
 await page.addInitScript(()=>{Object.defineProperty(navigator.storage,'persist',{value:async()=>true,configurable:true});});
 page.on('dialog',dialog=>dialog.accept());
});
test('configured AI plan creates group and members atomically, reloads and exports compatible records without secrets',async({page},info)=>{
 const errors:string[]=[];page.on('pageerror',e=>errors.push(e.message));const api=await mockProxy(page);await page.goto('/');await configure(page);
 await page.screenshot({path:info.outputPath('voice-settings.png'),fullPage:true});
 await command(page,'Create Goa trip, add me, Arun and Ravi, and hotel 3000 which I paid.');
 await expect(page.getByTestId('command-result')).toContainText('Review the complete action plan');await expect(page.getByTestId('command-result')).toContainText('1,000.00');await expect(page.locator('.group-row')).toHaveCount(0);
 await page.screenshot({path:info.outputPath('voice-multi-action-preview.png'),fullPage:true});
 await page.getByRole('button',{name:'Confirm action',exact:true}).click();
 await expect(page.getByTestId('balance-row').filter({hasText:'You'}).locator('.money')).toHaveText('+2,000.00');
 await expect(page.getByTestId('balance-row')).toHaveCount(3);expect(api.calls()).toBe(1);
 await expect(page.getByRole('button',{name:'Read aloud',exact:true})).toHaveCount(0);
 await page.reload();await page.getByRole('button',{name:'Open Goa trip',exact:true}).click();await expect(page.getByTestId('balance-row').filter({hasText:'You'})).toContainText('+2,000.00');
 await page.getByRole('button',{name:'Backup',exact:true}).click();const download=page.waitForEvent('download');await page.getByRole('button',{name:'Export backup',exact:true}).click();const file=info.outputPath('voice-backup.json');await(await download).saveAs(file);const backup=await readFile(file,'utf8');expect(backup).not.toContain('fake-browser-secret');expect(backup).toContain('workflow');
 await page.getByLabel('Choose backup JSON',{exact:true}).setInputFiles({name:'voice-backup.json',mimeType:'application/json',buffer:Buffer.from(backup)});await page.getByLabel('I understand this will replace all current data.',{exact:true}).check();await page.getByRole('button',{name:'Replace with backup',exact:true}).click();await expect(page.getByText('Backup imported and balances verified.',{exact:true})).toBeVisible();
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);expect(errors).toEqual([]);
});
test('ambiguous AI entities, malformed output, and cancelled previews never change balances',async({page},info)=>{
 await mockProxy(page);await page.goto('/');await configure(page);await createFriends(page);
 await page.getByLabel('Member name',{exact:true}).fill('Arun');await page.getByRole('button',{name:'Add member',exact:true}).click();await expect(page.locator('.members li').filter({hasText:'Arun'})).toHaveCount(2);
 await command(page,'Arun paid 900 for taxi');await expect(page.getByTestId('command-result')).toContainText('Choose the exact existing entity');await expect(page.getByTestId('command-result').getByRole('button',{name:/Arun/})).toHaveCount(2);
 await page.screenshot({path:info.outputPath('voice-ambiguity.png'),fullPage:true});
 await page.getByTestId('command-result').getByRole('button',{name:/Arun/}).first().click();await expect(page.getByRole('button',{name:'Confirm action',exact:true})).toBeVisible();await page.getByRole('button',{name:'Cancel action',exact:true}).click();
 await command(page,'broken response');await expect(page.getByTestId('command-result')).toContainText('The provider returned an invalid action plan.');
 for(const row of await page.getByTestId('balance-row').all())await expect(row.locator('.money')).toHaveText('0.00');
});
test('microphone lifecycle displays an editable transcript, stops tracks, and requires review',async({page},info)=>{
 const api=await mockProxy(page);
 await page.routeWebSocket('**/api/stt/live',ws=>{
  ws.send(JSON.stringify({event:'ready'}));let first=true;ws.onMessage(message=>{
   if(typeof message!=='string'&&first){first=false;ws.send(JSON.stringify({event:'transcript.partial',utterance_idx:0,text:'நான் dinner க்கு 1200 paid'}));}
   if(message==='end'){ws.send(JSON.stringify({event:'transcript.final',utterance_idx:0,text:'I paid 1200 for dinner'}));ws.send(JSON.stringify({event:'done'}));}
  });
 });
 await page.addInitScript(()=>{
  let stopped=0;(window as unknown as {stopped:()=>number}).stopped=()=>stopped;
  Object.defineProperty(navigator,'mediaDevices',{configurable:true,value:{getUserMedia:async()=>{
   const context=new AudioContext(),tone=context.createOscillator(),destination=context.createMediaStreamDestination();tone.connect(destination);tone.start();await context.resume();
   const track=destination.stream.getTracks()[0]!,stop=track.stop.bind(track);track.stop=()=>{stopped++;stop();tone.stop();void context.close();};return destination.stream;
  }}});
 });
 await page.goto('/');await configure(page);await createFriends(page);
 await page.getByRole('button',{name:'Start live transcription',exact:true}).click();await expect(page.getByRole('button',{name:'Stop and finish transcript',exact:true})).toBeVisible();await page.screenshot({path:info.outputPath('voice-recording.png'),fullPage:true});
 await expect(page.locator('.live-caption')).toContainText('1200');await page.getByRole('button',{name:'Stop and finish transcript',exact:true}).click();await expect(page.getByTestId('command-input')).toHaveValue('I paid 1200 for dinner');await expect(page.getByRole('button',{name:'Confirm action',exact:true})).toBeVisible();expect(api.sttCalls()).toBe(0);expect(api.calls()).toBe(1);expect(await page.evaluate(()=>(window as unknown as {stopped:()=>number}).stopped())).toBeGreaterThan(0);
 await page.getByTestId('command-input').fill('I paid 1200 for dinner');await page.getByRole('button',{name:'Review command',exact:true}).click();await expect(page.getByTestId('command-result')).toContainText('400.00');await page.screenshot({path:info.outputPath('voice-transcript-preview.png'),fullPage:true});await page.getByRole('button',{name:'Confirm action',exact:true}).click();await expect(page.getByTestId('balance-row').filter({hasText:'You'})).toContainText('+800.00');
 await page.getByRole('button',{name:'Start live transcription',exact:true}).click();await page.getByRole('button',{name:'Cancel recording or transcription',exact:true}).click();expect(api.sttCalls()).toBe(0);expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
});


test('AI expense correction and settlement use engine balances and explicit undo',async({page})=>{
 await mockProxy(page);await page.goto('/');await configure(page);await createFriends(page);
 const confirm=async(text:string)=>{await command(page,text);await page.getByRole('button',{name:'Confirm action',exact:true}).click();};
 const balance=()=>page.getByTestId('balance-row').filter({hasText:'You'}).locator('.money');
 await confirm('I paid 1200 for dinner');await expect(balance()).toHaveText('+800.00');
 await confirm('Change dinner to 1500');await expect(balance()).toHaveText('+1,000.00');
 await confirm('Ravi paid me back 200');await expect(balance()).toHaveText('+800.00');
 await command(page,'How much do I owe or receive?');await expect(page.getByTestId('command-result')).toContainText('800.00');
 await command(page,'Undo that');await page.getByRole('button',{name:'Confirm action',exact:true}).click();await expect(balance()).toHaveText('+1,000.00');
 await page.reload();await page.getByRole('button',{name:'Open Voice friends',exact:true}).click();await expect(balance()).toHaveText('+1,000.00');
});
