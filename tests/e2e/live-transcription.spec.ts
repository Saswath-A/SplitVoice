import {test,expect,type Page} from '../../apps/web/tests/playwright.js';
const initial={intent:{provider:'groq',model:'',format:'json',timeoutMs:20000},fallback:null,stt:{enabled:true,model:'saaras:v4',language:'en-IN',autoDetect:true,mode:'codemix'},previewFirst:true,instantLimit:'1000',selfName:'You',groupAliases:{}};
async function setup(page:Page){
 let config=structuredClone(initial),intents=0,clips=0;
 await page.route('**/api/**',route=>{
  const path=new URL(route.request().url()).pathname;
  if(path==='/api/health')return route.fulfill({json:{ok:true,service:'splitvoice-local-proxy',protocolVersion:1}});
  if(path==='/api/session')return route.fulfill({json:{csrf:'a'.repeat(48),config,credentials:{sarvam:true}}});
  if(path==='/api/config'){config=route.request().postDataJSON().config;return route.fulfill({json:{config,credentials:{sarvam:true}}});}
  if(path==='/api/intent')intents++;if(path==='/api/stt')clips++;
  return route.fulfill({status:400,json:{error:{code:'invalid-request'}}});
 });
 // Real Web Audio and AudioWorklet, with a synthetic in-memory microphone source.
 await page.addInitScript(()=>{
  Object.defineProperty(navigator.storage,'persist',{value:async()=>true,configurable:true});
  let stops=0;Object.defineProperty(window,'micStops',{get:()=>stops});
  Object.defineProperty(navigator,'mediaDevices',{configurable:true,value:{getUserMedia:async()=>{
   const context=new AudioContext(),tone=context.createOscillator(),destination=context.createMediaStreamDestination();tone.frequency.value=440;tone.connect(destination);tone.start();await context.resume();
   const track=destination.stream.getTracks()[0]!,stop=track.stop.bind(track);track.stop=()=>{stops++;stop();tone.stop();void context.close();};return destination.stream;
  }}});
 });
 await page.goto('/');await page.getByRole('button',{name:'AI and Voice settings',exact:true}).click();
 await page.getByLabel('Enable Sarvam microphone input',{exact:true}).check();await page.getByRole('button',{name:'Save speech settings',exact:true}).click();await page.getByRole('button',{name:'Continue to transcription',exact:true}).click();
 return {intents:()=>intents,clips:()=>clips};
}
test('streams real PCM capture, replaces live words, stops cleanly, and leaves classification explicit',async({page},info)=>{
 let frames=0;await page.routeWebSocket('**/api/stt/live',ws=>{
  ws.send(JSON.stringify({event:'ready',model:'saaras:v4',requestId:'safe-live-request'}));
  ws.onMessage(message=>{
   if(typeof message!=='string'){frames++;expect(message.byteLength).toBeLessThanOrEqual(3200);if(frames===1){ws.send(JSON.stringify({event:'transcript.partial',utterance_idx:0,text:'I paid'}));ws.send(JSON.stringify({event:'transcript.partial',utterance_idx:0,text:'I paid 900 for dinner'}));}}
   if(message==='end'){ws.send(JSON.stringify({event:'transcript.final',utterance_idx:0,text:'I paid 900 for dinner.'}));ws.send(JSON.stringify({event:'done'}));}
  });
 });
 const api=await setup(page);await page.getByRole('button',{name:'Start live transcription',exact:true}).click();
 await expect(page.locator('.live-caption')).toHaveText('I paid 900 for dinner',{timeout:45000});await expect(page.getByRole('button',{name:'Continue to classification',exact:true})).toBeDisabled();await expect(page.getByLabel('Recognized transcript',{exact:true})).toBeDisabled();
 await page.screenshot({path:info.outputPath('live-listening.png'),fullPage:true});await page.getByRole('button',{name:'Stop and finish transcript',exact:true}).click();
 await expect(page.getByLabel('Recognized transcript',{exact:true})).toHaveValue('I paid 900 for dinner.');await expect(page.getByRole('button',{name:'Continue to classification',exact:true})).toBeEnabled();expect(frames).toBeGreaterThan(0);expect(api.intents()).toBe(0);expect(api.clips()).toBe(0);expect(await page.evaluate(()=>(window as unknown as {micStops:number}).micStops)).toBe(1);
 await page.getByLabel('Recognized transcript',{exact:true}).fill('I paid 800 for dinner.');await page.screenshot({path:info.outputPath('live-finished.png'),fullPage:true});expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
});
test('cancel and provider failure discard partial words, release tracks and never classify',async({page})=>{
 let fail=false;await page.routeWebSocket('**/api/stt/live',ws=>{
  ws.send(JSON.stringify({event:'ready'}));let first=true;ws.onMessage(message=>{if(typeof message!=='string'&&first){first=false;ws.send(JSON.stringify({event:'transcript.partial',utterance_idx:0,text:'Unfinished amount'}));if(fail)ws.send(JSON.stringify({event:'error',code:'invalid-credentials',status:401,diagnostic:{requestId:'safe-error-id',stage:'transcription',provider:'sarvam',model:'saaras:v4'}}));}});
 });
 const api=await setup(page);await page.getByLabel('Recognized transcript',{exact:true}).fill('Original typed command');
 await page.getByRole('button',{name:'Start live transcription',exact:true}).click();await expect(page.locator('.live-caption')).toHaveText('Unfinished amount');await page.getByRole('button',{name:'Cancel recording or transcription',exact:true}).click();await expect(page.getByLabel('Recognized transcript',{exact:true})).toHaveValue('Original typed command');
 fail=true;await page.getByRole('button',{name:'Start live transcription',exact:true}).click();await expect(page.getByRole('alert')).toContainText('provider rejected this API key');await expect(page.getByRole('alert')).toContainText('safe-error-id');await expect(page.getByLabel('Recognized transcript',{exact:true})).toHaveValue('Original typed command');expect(await page.evaluate(()=>(window as unknown as {micStops:number}).micStops)).toBe(2);expect(api.intents()).toBe(0);expect(api.clips()).toBe(0);
});
