import { voiceText } from './messages.js';
import { ActionIssue } from '../actions/types.js';
import { localDate } from '../actions/handlers.js';
export const normalize = (s:string) => s.normalize('NFKC').toLocaleLowerCase('en').replace(/\s+/g,' ').trim();
const selfWords = ['self','i','me','myself','நான்','எனக்கு','என்னை','naan','enakku','मैं','मुझे','मैंने','maine','mujhe','main'];
export const isSelf = (s:string) => selfWords.includes(normalize(s));
export function distance(a:string,b:string):number {
  const x=Array.from(normalize(a)), y=Array.from(normalize(b)); if(x.length>200||y.length>200)return Math.max(x.length,y.length); let row=y.map((_,i)=>i+1); row.unshift(0);
  for (let i=1;i<=x.length;i++) { const next=[i]; for(let j=1;j<=y.length;j++) next[j]=Math.min(next[j-1]!+1,row[j]!+1,row[j-1]!+(x[i-1]===y[j-1]?0:1)); row=next; }
  return row[y.length]!;
}
export type Candidate = { id:string; name:string; aliases?:string[] };
export function candidates(reference:string, values:Candidate[]):{ exact:boolean; matches:Candidate[] } {
  const ref=normalize(reference), exact=values.filter(v=>v.id===reference || [v.name,...v.aliases??[]].some(n=>normalize(n)===ref));
  if (exact.length) return { exact:true, matches:exact };
  return { exact:false, matches:values.filter(v=>[v.name,...v.aliases??[]].some(n=>distance(n,ref)<=Math.min(3,Math.max(1,Math.floor(Array.from(ref).length/4))))) };
}
const aliases:Record<string,string[]> = { today:['today','இன்று','இன்னைக்கு','inniku','आज','aaj'], yesterday:['yesterday','நேற்று','நேத்து','nethu','कल','kal'], 'last month':['last month','கடந்த மாதம்','pichle mahine','पिछले महीने'] };
export function resolveDate(raw:string, now:string, zone:string, edge:'from'|'to'|'date'='date'):string {
  const value=normalize(raw); if (/^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(value))) return value;
  const today=localDate(now,zone), date=new Date(`${today}T12:00:00Z`);
  const canonical=Object.entries(aliases).find(([,names])=>names.includes(value))?.[0] ?? value;
  if(canonical==='yesterday') date.setUTCDate(date.getUTCDate()-1);
  else if(canonical==='last month') { if(edge==='date')throw new ActionIssue({code:'clarification',message:voiceText('date')}); date.setUTCDate(1); if(edge==='to') date.setUTCDate(0); else date.setUTCMonth(date.getUTCMonth()-1); }
  else if(canonical!=='today') {
    const m=/^last (sunday|monday|tuesday|wednesday|thursday|friday|saturday)$/.exec(canonical);
    if(!m) throw new ActionIssue({code:'clarification',message:voiceText('date')});
    const target=['sunday','monday','tuesday','wednesday','thursday','friday','saturday'].indexOf(m[1]!);
    date.setUTCDate(date.getUTCDate()-((date.getUTCDay()-target+7)%7||7));
  }
  return date.toISOString().slice(0,10);
}
export function dateMentioned(raw:string, transcript:string):boolean {
  const text=normalize(transcript), value=normalize(raw);
  return text.includes(value) || Object.values(aliases).some(list=>list.includes(value) && list.some(a=>text.includes(a)));
}
export const allMentioned = (s:string) => /everyone|everybody|all members|எல்லாரு|அனைவரு|ellar|எல்லோ|सब|sab|sabhi/i.test(s);

export const selfMentioned = (s:string) => /\b(i|me|myself|maine|mujhe|main|naan|enakku)\b|நான்|எனக்கு|என்னை|मैं|मुझे|मैंने/i.test(s);
