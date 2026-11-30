import {test,expect} from '../../apps/web/tests/playwright.js';
import {pathToFileURL} from 'node:url';
import {resolve} from 'node:path';

test('browser reaches the real local session/CSRF proxy without exposing or persisting credentials',async({page})=>{
 const {createProxy}=await import(pathToFileURL(resolve(process.cwd(),'../proxy/dist/server.js')).href) as typeof import('../../apps/proxy/src/server.js');
 const backend=createProxy(async()=>{throw Error('This configuration-only browser test must not call an upstream API.');},{});
 await new Promise<void>((resolve,reject)=>{backend.server.once('error',reject);backend.server.listen(8787,'127.0.0.1',resolve);});
 try{
  await page.goto('/');await page.getByRole('button',{name:'AI and Voice settings',exact:true}).click();
  await page.getByLabel('Model ID',{exact:true}).fill('configuration-test-only');
  await page.getByLabel('groq API key (session only)',{exact:true}).fill('fake-real-proxy-test');
  await page.getByRole('button',{name:'Save AI settings',exact:true}).click();
  await expect(page.getByRole('status').filter({hasText:'Settings saved.'})).toBeVisible();
  await expect(page.getByLabel('groq API key (session only)',{exact:true})).toHaveValue('');
  const session=[...backend.sessions.values()].find(s=>s.keys.groq==='fake-real-proxy-test');expect(session).toBeDefined();
  const persisted=await page.evaluate(async()=>{const db=await new Promise<IDBDatabase>((resolve,reject)=>{const req=indexedDB.open('splitvoice');req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error);});try{if(!db.objectStoreNames.contains('settings'))return '';return await new Promise<string>((resolve,reject)=>{const req=db.transaction('settings').objectStore('settings').getAll();req.onsuccess=()=>resolve(JSON.stringify(req.result));req.onerror=()=>reject(req.error);});}finally{db.close();}});
  expect(persisted).toContain('configuration-test-only');expect(persisted).not.toContain('fake-real-proxy-test');
  await page.getByRole('button',{name:'Disconnect credential session',exact:true}).click();await expect(page.getByRole('status').filter({hasText:'Session keys cleared.'})).toBeVisible();expect([...backend.sessions.values()].some(s=>s.keys.groq==='fake-real-proxy-test')).toBe(false);
 }finally{backend.server.closeAllConnections();await new Promise<void>((resolve,reject)=>backend.server.close(e=>e?reject(e):resolve()));}
});
