import { spawn } from 'node:child_process';
const jobs=[['--filter','@splitvoice/proxy','dev'],['--filter','@splitvoice/web','dev']].map(args=>spawn('pnpm',args,{stdio:'inherit',shell:process.platform==='win32'}));
let stopping=false;
function stop(code=0){if(stopping)return;stopping=true;for(const job of jobs){if(job.pid&&job.exitCode===null)try{job.kill('SIGTERM');}catch{}}process.exitCode=code;}
for(const signal of ['SIGINT','SIGTERM'])process.on(signal,()=>stop());
for(const job of jobs){job.on('error',()=>stop(1));job.on('exit',code=>{if(!stopping)stop(code??1);});}
