import {readFile} from 'node:fs/promises';
const files=process.argv.slice(2);if(!files.length)throw Error('Pass two or more benchmark-results JSON paths.');
const reports=await Promise.all(files.map(async file=>({file,...JSON.parse(await readFile(file,'utf8'))})));
console.log('| Run | Cases | Intent | Entities | Exact plan | JSON | Clarification | False execution | Avg ms | P95 ms | Reported usage |');
console.log('| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |');
for(const r of reports){const m=r.metrics;console.log(`| ${r.mode}: ${r.provider??'label replay'}/${r.model??'self-check'} | ${r.count} | ${m.intentAccuracy} | ${m.entityAccuracy} | ${m.exactPlanMatch} | ${m.schemaValidity} | ${m.clarificationCorrectness} | ${m.falseExecutionRate} | ${m.averageLatencyMs} | ${m.p95LatencyMs} | ${JSON.stringify(r.usage)} |`);}
if(reports.some(r=>r.mode!=='live'))console.log('\nMock label replay checks the harness only; it is not a provider capability result.');
