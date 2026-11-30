import { readdir,readFile } from 'node:fs/promises';
import {createRequire} from 'node:module';
import {spawnSync} from 'node:child_process';
const require=createRequire(new URL('../packages/shared/package.json',import.meta.url));const ts=require('typescript');
const roots=['packages/shared/src','packages/shared/test','apps/web/src','apps/proxy/src','apps/proxy/test','tests/e2e','scripts'];
const files=[];async function walk(dir){for(const e of await readdir(dir,{withFileTypes:true})){const p=`${dir}/${e.name}`;if(e.isDirectory())await walk(p);else if(/\.(ts|tsx|mjs)$/.test(p)&&p!=='packages/shared/src/core.ts')files.push(p);}}
for(const root of roots)await walk(root);
let errors=0;function fail(file,message){console.error(`${file}: ${message}`);errors++;}
for(const file of files){
 const source=await readFile(file,'utf8');
 if(/\.(ts|tsx)$/.test(file)){
  const parsed=ts.createSourceFile(file,source,ts.ScriptTarget.Latest,true,file.endsWith('tsx')?ts.ScriptKind.TSX:ts.ScriptKind.TS);
  for(const d of parsed.parseDiagnostics)fail(file,ts.flattenDiagnosticMessageText(d.messageText,' '));
 }else if(spawnSync(process.execPath,['--check',file]).status!==0)fail(file,'Invalid JavaScript syntax');
 if(file.startsWith('apps/web/src/')&&!file.endsWith('.test.ts')){
  if(/speechSynthesis|SpeechSynthesisUtterance|VITE_[A-Z_]*(?:KEY|TOKEN|SECRET)/.test(source))fail(file,'Speech playback and frontend secrets are prohibited.');
  if(/console\.(?:log|error|debug)\(/.test(source))fail(file,'User transcripts and credentials must not be logged.');
 }
 if(file.startsWith('apps/proxy/src/')&&/console\.(?:error|debug)\(/.test(source))fail(file,'Avoid logging provider response bodies or credentials.');
 if(/^(?:<{7}|={7}|>{7})/m.test(source))fail(file,'Unresolved merge marker');
}
if(errors)process.exitCode=1;else console.log(`Syntax and project policy lint passed (${files.length} files). Run pnpm typecheck for semantic checks.`);
