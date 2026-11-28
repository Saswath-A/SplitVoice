import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { RuleBasedParser, type ParserContext } from '../src/actions/parser.js';
const cases = JSON.parse(readFileSync(new URL('./natural-language-evaluation.json', import.meta.url), 'utf8')) as { id:string; lang:string; input:string; expectedAction:string; support:string }[];
const context: ParserContext = {
  currentUser:'you', localDate:'2026-11-27', timeZone:'Asia/Kolkata', currency:'INR', locale:'en',
  activeGroup: { id:'friends', name:'Friends', members:['You','Rahul','Arun','Priya'].map(name => ({ id:name.toLowerCase(), name, aliases:[] })) },
  recentExpenses:[{ id:'dinner-1', title:'dinner', date:'2026-11-26' }], recentExpenseId:'dinner-1', lastOwnExpenseId:'dinner-1',
};
for (const row of cases) {
  if (row.lang !== 'en') it.skip(`${row.id}: ${row.lang} future AI evaluation; not supported by English rules`, () => {});
  else it(`${row.id}: ${row.input}`, async () => {
    const result = await new RuleBasedParser().parse(row.input, context);
    expect(result).toMatchObject({ status:'parsed', action:{ action:row.expectedAction } });
  });
}
it('reports language coverage honestly', () => {
  const skipped = cases.filter(row => row.lang !== 'en').length;
  console.info(`English rule evaluation: ${cases.length - skipped} cases; skipped ${skipped} future multilingual cases.`);
  expect(skipped).toBe(4);
});
