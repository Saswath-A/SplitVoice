import {afterEach,it,expect,vi} from 'vitest';
import {ProxyClient,ApiError,initialConfig} from './ai-client.js';
afterEach(()=>vi.unstubAllGlobals());
const session=(csrf='csrf-1',credentials:Record<string,boolean>={groq:true})=>({csrf,config:structuredClone(initialConfig),credentials,credentialSources:{groq:'session'}});
it('coalesces simultaneous session bootstraps so cookie and CSRF cannot diverge',async()=>{
 const client=new ProxyClient();let count=0;vi.stubGlobal('fetch',async()=>{count++;await new Promise(r=>setTimeout(r,5));return Response.json(session());});
 const replies=await Promise.all([client.session(),client.session(),client.session()]);expect(count).toBe(1);expect(replies.map(r=>r.csrf)).toEqual(['csrf-1','csrf-1','csrf-1']);expect(client.csrf).toBe('csrf-1');
});
it('recovers an expired local session once and reapplies preferences without resending old keys',async()=>{
 const client=new ProxyClient();client.csrf='expired';client.config.intent.model='chosen-model';const calls:{path:string;body:unknown;csrf:string|null}[]=[];
 vi.stubGlobal('fetch',async(path:string,init:RequestInit)=>{
  calls.push({path,body:init.body?JSON.parse(String(init.body)):undefined,csrf:new Headers(init.headers).get('x-splitvoice-csrf')});
  if(path==='/api/session')return Response.json(session('fresh',{}));
  if(path==='/api/config')return Response.json({credentials:{},config:client.config});
  if(new Headers(init.headers).get('x-splitvoice-csrf')==='expired')return Response.json({error:{code:'session-required'}},{status:401});
  return Response.json({ok:true});
 });
 await client.call('/test',{target:'intent'});expect(calls.map(c=>c.path)).toEqual(['/api/test','/api/session','/api/config','/api/test']);expect(calls[2]!.body).toEqual({config:client.config,keys:{}});expect(calls.at(-1)!.csrf).toBe('fresh');
});
it('never retries rejected provider credentials and preserves safe status diagnostics',async()=>{
 const client=new ProxyClient();client.csrf='valid';let count=0;
 vi.stubGlobal('fetch',async()=>{count++;return Response.json({error:{code:'invalid-credentials',diagnostic:{requestId:'safe-id',stage:'intent',provider:'groq',upstreamStatus:401}}},{status:401});});
 try{await client.call('/intent',{transcript:'private words'});throw Error('expected failure');}catch(e){expect(e).toBeInstanceOf(ApiError);expect((e as ApiError).diagnostic?.upstreamStatus).toBe(401);}
 expect(count).toBe(1);expect(JSON.stringify(client.report())).not.toContain('private words');
});
it('trims keys, omits secrets from reports, and saves speech independently of intent configuration',async()=>{
 const client=new ProxyClient();client.csrf='valid';client.config.intent.model='saved-model';let posted:Record<string,unknown>={};
 vi.stubGlobal('fetch',async(_path:string,init:RequestInit)=>{posted=JSON.parse(String(init.body));return Response.json({credentials:{sarvam:true},credentialSources:{sarvam:'session'}});});
 const config=structuredClone(client.config);config.stt.enabled=true;config.intent={...config.intent,provider:'custom',model:'unfinished',baseUrl:''};
 await client.configure(config,{sarvam:'  fake-private-key\n'},false,'speech');expect(posted.keys).toEqual({sarvam:'fake-private-key'});expect(posted.section).toBe('speech');expect(client.config.intent.model).toBe('saved-model');expect(JSON.stringify(client.report())).not.toContain('fake-private-key');expect(client.credentialSources.sarvam).toBe('session');
});
it('bounds request history and treats an HTML error as an unavailable proxy',async()=>{
 const client=new ProxyClient();vi.stubGlobal('fetch',async()=>new Response('<html>proxy down</html>',{status:502}));
 for(let i=0;i<22;i++)await expect(client.health()).rejects.toMatchObject({code:'proxy-unavailable',status:502});expect(client.trace).toHaveLength(20);
});

it('explains pasted authorization headers or multiline keys before sending anything',async()=>{
 const client=new ProxyClient();const fetcher=vi.fn();vi.stubGlobal('fetch',fetcher);
 for(const key of ['Bearer fake-private-key','api-subscription-key: fake-private-key','first-line\nsecond-line'])await expect(client.configure(initialConfig,{sarvam:key})).rejects.toMatchObject({code:'invalid-key-format'});
 expect(fetcher).not.toHaveBeenCalled();
});
