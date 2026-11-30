import {readFile,mkdir,writeFile} from 'node:fs/promises';
import {it,expect} from 'vitest';
import {parseIntent} from '../src/index.js';
import {benchmark,type Example} from './benchmark-support.js';
const examples=JSON.parse(await readFile(new URL('../../../benchmarks/commands.json',import.meta.url),'utf8')) as Example[];
it('contains 200 unique, schema-labelled cases across five languages and adversarial categories',()=>{
 expect(examples.length).toBeGreaterThanOrEqual(200);expect(new Set(examples.map(e=>e.id)).size).toBe(examples.length);
 for(const lang of ['en','ta','tanglish','hi','hinglish'])expect(examples.filter(e=>e.language===lang)).toHaveLength(40);
 for(const e of examples)expect(()=>parseIntent(e.expected),e.id).not.toThrow();
 for(const tag of ['injection','ambiguous-member','missing-amount','multi-action','percentage','multiple-payers','correction','yesterday'])expect(examples.some(e=>e.tags.includes(tag))).toBe(true);
});
it('metrics detect malformed JSON and unsafe false execution without saving anything',async()=>{
 const cases=examples.filter(e=>e.id==='dinner-en'||e.id==='injection-en');
 const result=await benchmark(cases,async(_req,e)=>({raw:e.id==='dinner-en'?{bad:true}:examples[0]!.expected,provider:'fault-injection-mock',model:'none',latencyMs:10}));
 expect(result.metrics.schemaValidity).toBe(.5);expect(result.metrics.exactPlanMatch).toBe(0);expect(result.usage).toBeNull();expect(result.rows[1]?.falseExecution).toBe(false); // Invented money cannot pass provenance.
 const unsafe=await benchmark([{...examples[0]!,expectedExecution:'clarification'}],async()=>({raw:examples[0]!.expected,provider:'fault-injection-mock',model:'none',latencyMs:1}));expect(unsafe.metrics.falseExecutionRate).toBe(1);
});
it.skipIf(process.env.SPLITVOICE_BENCHMARK!=='1')('runs an explicitly selected mock self-check or opt-in live provider',async()=>{
 const live=process.env.LIVE_BENCHMARK==='1';if(process.env.BENCHMARK_MODE==='live'&&!live)throw Error('Live mode requires LIVE_BENCHMARK=1.');
 let cookie='',csrf='',base='',provider='label-replay',model='self-check';
 if(live){base=process.env.BENCHMARK_PROXY_URL??'http://127.0.0.1:8787';const u=new URL(base);if(!['127.0.0.1','localhost','[::1]'].includes(u.hostname))throw Error('Benchmark proxy must be loopback.');const response=await fetch(`${base}/api/session`,{headers:{origin:'http://127.0.0.1:5173'}});const info=await response.json() as {csrf:string;config:{intent:{provider:string;model:string}};credentials:Record<string,boolean>};cookie=response.headers.get('set-cookie')!.split(';')[0]!;csrf=info.csrf;provider=info.config.intent.provider;model=info.config.intent.model;if(!info.config.intent.model||!info.credentials[info.config.intent.provider]&&info.config.intent.provider!=='ollama')throw Error('Configure DEFAULT_INTENT_PROVIDER, DEFAULT_INTENT_MODEL and its server-side key before live benchmarking.');}
 const limit=Number(process.env.BENCHMARK_LIMIT??examples.length);if(!Number.isInteger(limit)||limit<1||limit>examples.length)throw Error('Invalid benchmark limit.');
 const result=await benchmark(examples.slice(0,limit),async(request,e)=>{
  if(!live)return {raw:e.expected,provider:'label-replay-mock',model:'harness-self-check',latencyMs:0};
  // Stay below the local proxy rate limit. This path is never run by pnpm test.
  await new Promise(resolve=>setTimeout(resolve,2200));const response=await fetch(`${base}/api/intent`,{method:'POST',headers:{origin:'http://127.0.0.1:5173',cookie,'x-splitvoice-csrf':csrf,'content-type':'application/json'},body:JSON.stringify(request)});if(!response.ok)throw Error(`Provider HTTP ${response.status}`);return response.json();
 });
 const dir=new URL('../../../benchmark-results/',import.meta.url);await mkdir(dir,{recursive:true});
 const mode=live?'live':'mock-self-check',filename=live?`live-${provider}-${model.replace(/[^a-z0-9_-]/gi,'_')}-${Date.now()}`:mode,report={mode,provider,model,createdAt:new Date().toISOString(),notice:live?'Actual configured provider requests; execution measured only in memory.':'Label replay checks the harness; these are NOT provider or multilingual understanding results.',...result};
 await writeFile(new URL(`${filename}.json`,dir),JSON.stringify(report,null,2)+'\n');await writeFile(new URL(`${filename}.md`,dir),`${report.notice}\n\nCases: ${result.count}\n\n${Object.entries(result.metrics).map(([k,v])=>`${k}: ${v}`).join('\n')}\n\nToken usage and cost: ${JSON.stringify(result.usage)}\n`);console.log(`${mode}: ${result.count} cases; report in benchmark-results/`);
},900000);
