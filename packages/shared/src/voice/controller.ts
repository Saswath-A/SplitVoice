import { action, actionSchema, type Action } from '../actions/schemas.js';
import { actionRegistry } from '../actions/registry.js';
import { ActionIssue, type Context, type Effect, type ExecutionResult, type Plan, type Data } from '../actions/types.js';
import { planAction } from '../actions/handlers.js';
import { balances, settlementHistory, createCommandHandler, evolve, type Event, type EventStore, type Runtime, type Group } from '../domain.js';
import { commandSchema, type Command } from '../schemas.js';
import { parseRupees, parseDecimalHundredths, parseShareWeight } from '../presentation.js';
import { sum, safe } from '../money.js';
import { dependencySchema, parseIntent, type IntentPlan, type Dependency } from './protocol.js';
import { allMentioned, candidates, dateMentioned, isSelf, selfMentioned, normalize, resolveDate } from './resolution.js';
import { NAME_MATCH_CONFIG, normalizeName, resolveName } from './name-match.js';
import { voiceText } from './messages.js';
export type VoiceChoice = { key:string; id:string; label:string; disambiguator?:string };
export type UnknownMemberPrompt = {
  key: string;
  spoken: string;
  groupId: string;
  groupName: string;
  closestMatch?: { id: string; name: string; score: number };
  savedMatch?: { id: string; name: string };
};
export type NewMemberSummary = { id: string; name: string; groupId: string; groupName: string };
export type VoiceResult = ExecutionResult & { choices?:VoiceChoice[]; unknownMembers?:UnknownMemberPrompt[]; newMembers?:NewMemberSummary[] };
export type VoicePreferences = {
  selfName: string;
  previewFirst: boolean;
  instantLimit: string;
  groupAliases: Record<string,string[]>;
  savedMembers?: { id: string; name: string; aliases?: string[] }[];
  learnedAliases?: Record<string, string[]>;
  onLearnAlias?: (memberId: string, alias: string) => void;
};
type Outputs = { group?:string; members:string[]; expenses:string[] };
type Step = { id:string; title:string; data:Data; group?:Group; before?:NonNullable<Plan['before']>; after?:NonNullable<Plan['after']> };
type Pending = { scopeGroup:string|undefined; scopeActor:string; token:string; expectedLog:string; command:Command; result:VoiceResult; undo:Action|undefined; effects:Effect[]; groups:string[]; expenses:string[]; actor:string; learnedAliases:{memberId:string;alias:string}[] };
function validateNewMemberName(raw: string, existing: { name: string }[]): string | undefined {
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 80 || /^\d+$/.test(trimmed) || /[\x00-\x1F\x7F]/.test(trimmed)) return undefined;
  const key = normalizeName(trimmed);
  if (!key || existing.some(m => normalizeName(m.name) === key)) return undefined;
  return trimmed;
}
export class VoiceActionEngine {
  pending: Pending | undefined;
  private generation=0;
  private scopeActor:string|undefined;
  invalidatePreview(){this.generation++;this.pending=undefined;}
  readonly completed = new Map<string,VoiceResult>();
  private proposal: { raw:IntentPlan; transcript:string; choices:Record<string,string> } | undefined;
  private inFlight = new Map<string,Promise<VoiceResult>>();
  conversation: { groupId?:string; expenseId?:string; members:string[]; previous?:string; missing:string[]; clarification?:string } = { members:[], missing:[] };
  constructor(readonly store:EventStore, readonly runtime:Runtime & { key:()=>string }, readonly context:()=>Promise<Context>, readonly effect:(e:Effect)=>Promise<void>, readonly preferences:()=>VoicePreferences) {}
  sync(groupId?:string,actor?:string) { if(this.conversation.groupId!==groupId||(actor!==undefined&&this.scopeActor!==actor)) { this.cancel();this.scopeActor=actor; this.conversation={ ...(groupId?{groupId}:{}), members:[],missing:[] }; } }
  minimalContext(ctx:Context):Record<string,unknown> {
    const group=ctx.state.groups[ctx.groupId??''];
    return { activeGroup:group?.name??null, currentUser:group?.members.find(m=>m.id===ctx.actor)?.name??this.preferences().selfName,
      groups:Object.values(ctx.state.groups).slice(0,20).map(g=>({ name:g.name, aliases:this.preferences().groupAliases[g.id]??[] })),
      members:group?.members.map(m=>({ name:m.name,aliases:m.nicknames }))??[], currency:'INR', locale:'en', now:ctx.now, timeZone:ctx.timeZone,
      selectedExpense:this.conversation.expenseId?ctx.state.expenses[this.conversation.expenseId]?.expense.title:null,
      recentExpenses:Object.values(ctx.state.expenses).filter(e=>e.groupId===ctx.groupId&&!e.reversed).slice(-5).map(e=>({title:e.expense.title,date:e.expense.date??null})),
      recentMembers:this.conversation.members.slice(-4).map(id=>group?.members.find(m=>m.id===id)?.name).filter(Boolean), previousAction:this.conversation.previous??null,
      pendingPlan:this.proposal?.raw??null, missingFields:this.conversation.missing, clarification:this.conversation.clarification??null };
  }
  private result(status:VoiceResult['status'], response:string):VoiceResult { return {status,actionId:'CLARIFY',response,data:{kind:'message'},entities:{},issues:[],balanceChanges:{}}; }
  cancel():VoiceResult { this.generation++;this.pending=undefined; this.proposal=undefined; this.conversation.missing=[]; delete this.conversation.clarification; return this.result('cancelled',voiceText('cancelled')); }
  sourceFor(input:string) { return this.proposal && (this.conversation.missing.length>0 || /^(?:actually|change|exclude|include|split|yesterday|everyone|all|நேற்று|அது|कल)/i.test(input.trim())) ? `${this.proposal.transcript}\n${input}` : input; }
  async choose(key:string,id:string):Promise<VoiceResult> {
    if(!this.proposal) return this.result('cancelled',voiceText('empty'));
    return this.preview(this.proposal.raw,this.proposal.transcript,{...this.proposal.choices,[key]:id});
  }
  async preview(raw:unknown, transcript:string, selections:Record<string,string>={}):Promise<VoiceResult> {
    const generation=++this.generation;this.pending=undefined;
    let parsed:IntentPlan;
    try { parsed=parseIntent(raw); } catch { return this.result('invalid',voiceText('invalid')); }
    this.proposal={ raw:structuredClone(parsed), transcript, choices:{...selections} };
    if(parsed.requiresClarification) { this.conversation.missing=parsed.missingFields; this.conversation.clarification=parsed.clarification??voiceText('clarification'); return this.result('clarification',this.conversation.clarification); }
    const ctx=await this.context();if(generation!==this.generation)return this.result('cancelled',voiceText('cancelled'));const prefs=this.preferences(), original=JSON.stringify(ctx.events), token=this.runtime.key();
    let state=ctx.state, events=[...ctx.events], currentGroup=ctx.groupId,lastActor=ctx.actor;
    const referencedMembers=new Set<string>();
    const pendingLearnedAliases:{memberId:string;alias:string}[]=[];
    const addedMemberMap=new Map<string,string>();
    const newMembers:NewMemberSummary[]=[];
    const unknownPrompts=new Map<string,UnknownMemberPrompt>();
    const undoActions:Action[]=[];const outputs=new Map<string,Outputs>(), commands:Command[]=[], steps:Step[]=[], effects:Effect[]=[], groupIds:string[]=[], expenseIds:string[]=[];
    const selfName=ctx.state.groups[ctx.groupId??'']?.members.find(m=>m.id===ctx.actor)?.name??prefs.selfName;
    const fail=(key:Parameters<typeof voiceText>[0]):never=>{throw new ActionIssue({code:'clarification',message:voiceText(key)});};
    const resolveDependency=(ref:Dependency):string=>{
      const o=outputs.get(ref.ref); if(!o) return fail('dependency');
      const value=ref.entity==='group'?o.group:ref.entity==='member'?o.members[ref.index??0]:o.expenses[ref.index??0]; return value??fail('dependency');
    };
    const select=(ref:string, values:{id:string;name:string;aliases?:string[]}[], path:string, allowContext=false):string=>{
      const chosen=selections[path]; if(chosen) return values.find(v=>v.id===chosen)?.id??fail('unknown');
      const choice=(list:typeof values,message:string):never=>{const e=new ActionIssue({code:'clarification',message}) as ActionIssue & {choices:VoiceChoice[]};e.choices=list.map(v=>({key:path,id:v.id,label:`${v.name} · ${v.id}`}));throw e;};
      if(!allowContext&&!normalize(transcript).includes(normalize(ref))) return values.length?choice(values,voiceText('provenance')):fail('unknown');
      const found=candidates(ref,values);
      if(found.exact&&found.matches.length===1) return found.matches[0]!.id;
      if(found.matches.length) {
        const issue=new ActionIssue({code:found.exact?'ambiguous-entity':'fuzzy-entity',message:voiceText(found.exact?'entity':'fuzzy')}) as ActionIssue & {choices:VoiceChoice[]};
        issue.choices=found.matches.map(v=>({key:path,id:v.id,label:`${v.name} · ${v.id}`})); throw issue;
      }
      return values.length?choice(values,voiceText('unknown')):fail('unknown');
    };
    try {
      for(const [n,node] of parsed.actions.entries()) {
        const canonical=node.action.action as Action['action'];
        if(!actionRegistry[canonical]||actionRegistry[canonical].implementationStatus!=='implemented'||['READ_ALOUD','IMPORT_BACKUP','CONFIRM_ACTION'].includes(canonical)) return fail('unsupported');
        const groupRef=node.group;
        if(groupRef!==undefined) {
          if(typeof groupRef!=='string') { if(!node.dependsOn.includes(groupRef.ref)) return fail('dependency'); currentGroup=resolveDependency(groupRef); }
          else if(!['CURRENT','ACTIVE'].includes(groupRef)) currentGroup=select(groupRef,Object.values(state.groups).map(g=>({...g,aliases:prefs.groupAliases[g.id]??[]})),`${node.id}.group`);
        }
        const group=state.groups[currentGroup??''];
        if(actionRegistry[canonical].activeGroupRequired&&!group)return fail('unknown');
        let actor=ctx.actor;
        if(group&&!group.members.some(m=>m.id===actor)) {
          const matches=group.members.filter(m=>normalize(m.name)===normalize(selfName)); if(matches.length===1) actor=matches[0]!.id;
        }
        lastActor=actor;
        const member=(value:unknown,path:string,participant=false):string=>{
          const dep=dependencySchema.safeParse(value);
          if(dep.success) { if(!node.dependsOn.includes(dep.data.ref)) return fail('dependency'); const id=resolveDependency(dep.data); return group?.members.some(m=>m.id===id)?id:fail('unknown'); }
          const spokenRaw = typeof value === 'object' && value !== null && 'spoken' in value ? (value as { spoken: unknown }).spoken : value;
          if(typeof spokenRaw!=='string'||!group) return fail('unknown');
          let spoken = spokenRaw.trim();
          const spokenKey = `spoken:${normalizeName(spoken)}`;
          const chosen = selections[path] ?? selections[spokenKey];
          if (chosen) {
            if (chosen.startsWith('add:')) {
              const requested = chosen.slice(4).trim();
              const normKey = normalizeName(requested);
              const alreadyAdded = addedMemberMap.get(normKey);
              if (alreadyAdded) { referencedMembers.add(alreadyAdded); return alreadyAdded; }
              const validName = validateNewMemberName(requested, group.members);
              if (!validName) throw new ActionIssue({ code: 'duplicate-member', message: voiceText('duplicateMember') });
              if (commands.length >= 10) return fail('limit');
              const scopedAdd: Context = { ...ctx, state, events, actor, groupId: group.id };
              const plannedAdd = planAction(action('ADD_MEMBER', { name: validName }), scopedAdd, `${token}:part:${commands.length}`, this.runtime.id);
              const addCmd = plannedAdd.commands[0];
              if (!addCmd || addCmd.type === 'Batch' || addCmd.type === 'Workflow') return fail('engine');
              const addRes = createCommandHandler(this.runtime)(state, addCmd);
              if (!addRes.ok) throw new ActionIssue({ code: addRes.code, message: voiceText('duplicateMember') });
              commands.push(addCmd);
              state = addRes.events.reduce(evolve, state);
              events.push(...addRes.events);
              const addedEvent = addRes.events.find(e => e.type === 'MemberAdded');
              if (!addedEvent || addedEvent.type !== 'MemberAdded') return fail('engine');
              const newId = addedEvent.member.id;
              if (!groupIds.includes(group.id)) groupIds.push(group.id);
              addedMemberMap.set(normKey, newId);
              newMembers.push({ id: newId, name: validName, groupId: group.id, groupName: group.name });
              steps.push({ id: `add-${newMembers.length}`, title: actionRegistry.ADD_MEMBER.title, data: plannedAdd.data, group: state.groups[group.id]! });
              referencedMembers.add(newId);
              return newId;
            }
            if (chosen.startsWith('rename:')) {
              spoken = chosen.slice(7).trim();
            } else {
              const targetId = chosen.startsWith('use:') ? chosen.slice(4) : chosen;
              const target = group.members.find(m => m.id === targetId);
              if (!target) return fail('unknown');
              if (normalizeName(spoken) && normalizeName(target.name) !== normalizeName(spoken)) {
                pendingLearnedAliases.push({ memberId: target.id, alias: spoken });
              }
              referencedMembers.add(target.id);
              return target.id;
            }
          }
          if(isSelf(spoken)) { if(!selfMentioned(transcript)&&!(participant&&allMentioned(transcript))) return fail('provenance'); return group.members.some(m=>m.id===actor)?actor:fail('self'); }
          if(['him','her','அவரை','उसको'].includes(normalize(spoken))) {
            const recent=this.conversation.members.length===1?this.conversation.members[0]:undefined; if(!recent||!group.members.some(m=>m.id===recent))return fail('entity');return recent;
          }
          if(!participant || !allMentioned(transcript)) {
            if(!normalizeName(transcript).includes(normalizeName(spoken)) && !normalize(transcript).includes(normalize(spoken))) {
              return group.members.length ? (() => { const e=new ActionIssue({code:'clarification',message:voiceText('provenance')}) as ActionIssue & {choices:VoiceChoice[]}; e.choices=group.members.map(v=>({key:path,id:v.id,label:`${v.name} · ${v.id}`})); throw e; })() : fail('unknown');
            }
          }
          const recentExpensesByMember: Record<string, string> = {};
          const recentExpenseMembers: string[] = [];
          for (const exp of Object.values(state.expenses).filter(e => e.groupId === group.id && !e.reversed).slice(-5)) {
            for (const p of exp.expense.payers) { recentExpensesByMember[p.member] = exp.expense.title; recentExpenseMembers.push(p.member); }
            for (const id of Object.keys(exp.expense.shares)) { recentExpensesByMember[id] = exp.expense.title; recentExpenseMembers.push(id); }
          }
          const memberCandidates = group.members.map(m => {
            const savedEntry = (prefs.savedMembers ?? []).find(s => normalizeName(s.name) === normalizeName(m.name));
            return { id: m.id, name: m.name, aliases: [...m.nicknames, ...(prefs.learnedAliases?.[m.id] ?? []), ...(savedEntry?.aliases ?? [])] };
          });
          const otherGroupMemberIds = Object.values(state.groups).filter(g => g.id !== group.id).flatMap(g => g.members.map(m => m.id));
          const resolved = resolveName(spoken, memberCandidates, {
            currentUserId: actor,
            recentMembers: this.conversation.members,
            recentExpenseMembers,
            recentExpensesByMember,
            activeGroupMemberIds: group.members.map(m => m.id),
            otherGroupMemberIds,
          });
          if (resolved.kind === 'exact' || resolved.kind === 'confident') {
            const id = resolved.matches[0]!.id;
            referencedMembers.add(id);
            return id;
          }
          if (resolved.kind === 'ambiguous') {
            const firstMatch = resolved.matches[0];
            if (resolved.matches.length === 1 && firstMatch && firstMatch.score < NAME_MATCH_CONFIG.HIGH) {
              // Single fuzzy match between LOW and HIGH: offer both "Did you mean?" and "Add as new person"
              const closestMember = group.members.find(m => m.id === firstMatch.id);
              const existingKeys = new Set(group.members.map(m => normalizeName(m.name)));
              const savedCandidates = (prefs.savedMembers ?? []).filter(s => !existingKeys.has(normalizeName(s.name)));
              const savedMatchRes = resolveName(spoken, savedCandidates);
              const savedMatch = savedMatchRes.kind !== 'none' ? savedCandidates.find(s => s.id === savedMatchRes.matches[0]?.id) : undefined;
              unknownPrompts.set(spokenKey, {
                key: spokenKey,
                spoken,
                groupId: group.id,
                groupName: group.name,
                ...(closestMember ? { closestMatch: { id: closestMember.id, name: closestMember.name, score: firstMatch.score } } : {}),
                ...(savedMatch ? { savedMatch: { id: savedMatch.id, name: savedMatch.name } } : {}),
              });
              return group.members[0]?.id ?? actor;
            }
            const issue = new ActionIssue({ code: 'ambiguous-entity', message: voiceText('entity') }) as ActionIssue & { choices: VoiceChoice[] };
            issue.choices = resolved.matches.map(m => {
              const cand = group.members.find(gm => gm.id === m.id)!;
              return { key: path, id: m.id, label: m.disambiguator ? `${cand.name} (${m.disambiguator})` : `${cand.name} · ${cand.id}`, ...(m.disambiguator ? { disambiguator: m.disambiguator } : {}) };
            });
            throw issue;
          }
          // resolved.kind === 'none' -> collect into combined unknownMembers prompt
          const existingKeys = new Set(group.members.map(m => normalizeName(m.name)));
          const savedCandidates = (prefs.savedMembers ?? []).filter(s => !existingKeys.has(normalizeName(s.name)));
          const savedMatchRes = resolveName(spoken, savedCandidates);
          const savedMatch = savedMatchRes.kind !== 'none' ? savedCandidates.find(s => s.id === savedMatchRes.matches[0]?.id) : undefined;
          unknownPrompts.set(spokenKey, {
            key: spokenKey,
            spoken,
            groupId: group.id,
            groupName: group.name,
            ...(savedMatch ? { savedMatch: { id: savedMatch.id, name: savedMatch.name } } : {}),
          });
          return group.members[0]?.id ?? actor;
        };
        const expense=(value:unknown,path:string):unknown=>{
          const dep=dependencySchema.safeParse(value);
          if(dep.success) { if(!node.dependsOn.includes(dep.data.ref)) return fail('dependency'); return resolveDependency(dep.data); }
          if(typeof value==='string'&&['CURRENT','LAST','it','that','previous','அது','वह'].includes(value)) return this.conversation.expenseId??fail('entity');
          if(typeof value==='object'&&value!==null) {
            const r=value as {title:string;date:string}; if(!dateMentioned(r.date,transcript)) return fail('dateSource');
            return {title:r.title,date:resolveDate(r.date,ctx.now,ctx.timeZone)};
          }
          const id=select(String(value),Object.values(state.expenses).filter(e=>e.groupId===currentGroup&&!e.reversed).map(e=>({id:e.expense.id,name:e.expense.title})),path); this.conversation.expenseId=id; return id;
        };
        const money=(value:unknown,key:string):number=>{
          if(typeof value!=='string') return fail('money');
          if(/dollars?|usd|euros?|gbp|pounds?|\$/i.test(transcript))return fail('currency');
          const clean=value.replaceAll(',',''); const amount=parseRupees(clean);
          const tokens=[...transcript.matchAll(/[0-9]+(?:,[0-9]+)*(?:\.[0-9]{1,2})?/g)].map(m=>{try{return parseRupees(m[0].replaceAll(',',''));}catch{return -1;}});
          const defaultCharge=amount===0&&['tax','service','tip'].includes(key)&&['CREATE_EXPENSE','CREATE_MULTIPLE_EXPENSES'].includes(canonical);
          return defaultCharge||tokens.includes(amount)?amount:fail('money');
        };
        const transform=(value:unknown,path:string,key='', parent:Record<string,unknown>={}):unknown=>{
          if(key==='payee'&&(typeof value!=='string'||!normalize(transcript).includes(normalize(value))))return fail('provenance');
          if(key==='expense') return expense(value,path);
          if(key==='settlement') {
            const list=settlementHistory(state,currentGroup??'').filter(p=>!p.reversed);
            if(value==='CURRENT'&&this.conversation.previous==='RECORD_SETTLEMENT')return list.at(-1)?.id??fail('entity');
            return select(String(value),list.map(p=>({id:p.id,name:p.id})),path);
          }
          if(['member','counterparty','from','to'].includes(key)) return member(value,path);
          if(key==='group'&&canonical==='SWITCH_GROUP')return select(String(value),Object.values(state.groups).map(g=>({...g,aliases:prefs.groupAliases[g.id]??[]})),path);
          if(key==='group') return value;
          if(['date','fromDate','toDate'].includes(key)) { if(typeof value!=='string'||!dateMentioned(value,transcript)) return fail('dateSource'); return resolveDate(value,ctx.now,ctx.timeZone); }
          if(['amount','total','tax','service','tip'].includes(key)) return money(value,key);
          if(key==='values'&&value&&typeof value==='object') {
            const split=parent.split??(canonical==='SET_SHARE_SPLIT'?'shares':canonical==='SET_PERCENTAGE_SPLIT'?'percent':canonical==='SET_EXACT_SPLIT'?'exact':undefined);
            if(!split) return fail('clarification');
            const entries=Object.entries(value).map(([ref,v])=>{
              const id=member(ref,`${path}.${ref}`,true); if(typeof v!=='string') return fail('money');
              const amount=split==='shares'?parseShareWeight(v):parseDecimalHundredths(v.replaceAll(',',''));
              const source=split==='shares'?[...transcript.matchAll(/\d+/g)].some(m=>m[0]===v):[...transcript.matchAll(/[0-9]+(?:\.[0-9]{1,2})?/g)].some(m=>parseRupees(m[0])===amount);
              if(!source) return fail('money'); return [id,amount] as const;
            });if(new Set(entries.map(([id])=>id)).size!==entries.length)return fail('entity');return Object.fromEntries(entries);
          }
          if(Array.isArray(value)) return value.map((v,i)=> ['members','sharedBy','excluded'].includes(key)?member(v,`${path}.${i}`,true):transform(v,`${path}.${i}`));
          if(value&&typeof value==='object') return Object.fromEntries(Object.entries(value).map(([k,v])=>[k,transform(v,`${path}.${k}`,k,value as Record<string,unknown>)]));
          return value;
        };
        let params=structuredClone(node.action.params) as Record<string,unknown>;
        if(['LIST_EXPENSES','SEARCH_EXPENSES'].includes(canonical)) {
          for(const k of ['from','to']) if(typeof params[k]==='string') { if(!dateMentioned(params[k] as string,transcript)) return fail('dateSource'); params[k]=resolveDate(params[k] as string,ctx.now,ctx.timeZone,k as 'from'|'to'); }
          const {from,to,...rest}=params; params=transform(rest,node.id) as Record<string,unknown>; if(from!==undefined) params.from=from;if(to!==undefined) params.to=to;
        } else params=transform(params,node.id) as Record<string,unknown>;
        if(canonical==='CREATE_EXPENSE'&&params.total===undefined) params.total=sum((params.payers as {amount:number}[]).map(p=>p.amount));
        if(canonical==='CREATE_GROUP'||canonical==='ADD_MEMBER') {
          if (canonical === 'ADD_MEMBER') {
            if (typeof params.groupRef === 'string') currentGroup = select(params.groupRef, Object.values(state.groups).map(g => ({ ...g, aliases: prefs.groupAliases[g.id] ?? [] })), `${node.id}.groupRef`);
            if (Array.isArray(params.aliases)) { /* aliases handled on confirm if needed */ }
            delete params.groupRef;
            delete params.aliases;
          }
          const name=String(params.name); if(isSelf(name)) { if(!selfMentioned(transcript)) return fail('provenance'); params.name=selfName||fail('self'); }
          else if(!normalize(transcript).includes(normalize(name))) return fail('provenance');
        }
        if (unknownPrompts.size > 0) {
          const e = new ActionIssue({ code: 'unknown_member', message: voiceText('unknownMember') }) as ActionIssue & { unknownMembers: UnknownMemberPrompt[] };
          e.unknownMembers = [...unknownPrompts.values()];
          throw e;
        }
        if(canonical==='ADD_MEMBERS') params.names=(params.names as string[]).map(name=>isSelf(name)?(selfMentioned(transcript)?selfName||fail('self'):fail('provenance')):normalize(transcript).includes(normalize(name))?name:fail('provenance'));
        const actions:Action[]=canonical==='ADD_MEMBERS'?(params.names as string[]).map(name=>action('ADD_MEMBER',{name})):canonical==='CREATE_MULTIPLE_EXPENSES'?(params.expenses as Record<string,unknown>[]).map(e=>actionSchema.parse({action:'CREATE_EXPENSE',params:e})): [actionSchema.parse({action:canonical,params})];
        const output:Outputs={members:[],expenses:[]};
        for(const input of actions) {
          if(commands.length>=10) return fail('limit');
          const scoped:Context={...ctx,state,events,actor,...(currentGroup?{groupId:currentGroup}:{}),...(this.conversation.expenseId?{recentExpenseId:this.conversation.expenseId}:{})};
          const planned=planAction(input,scoped,`${token}:part:${commands.length}`,this.runtime.id);
          const command=planned.commands[0];
          if(command) {
            if(command.type==='Batch'||command.type==='Workflow') return fail('limit');
            const result=createCommandHandler(this.runtime)(state,command); if(!result.ok) throw new ActionIssue({code:result.code,message:voiceText('engine')});
            commands.push(command); state=result.events.reduce(evolve,state); events.push(...result.events);
            for(const e of result.events) {
              if(e.groupId&&!groupIds.includes(e.groupId))groupIds.push(e.groupId);
              if(e.type==='GroupCreated') { currentGroup=e.group.id;output.group=e.group.id;groupIds.push(e.group.id); }
              if(e.type==='MemberAdded') output.members.push(e.member.id);
              if(e.type==='ExpenseCommitted') {output.expenses.push(e.expense.id);expenseIds.push(e.expense.id);}
            }
          }
          if(planned.undo)undoActions.push(planned.undo);
          if(planned.effect) effects.push(planned.effect);
          steps.push({id:node.id,title:actionRegistry[input.action].title,data:planned.data,...(state.groups[currentGroup??'']?{group:state.groups[currentGroup!]!}:{}),...(planned.before?{before:planned.before}:{}),...(planned.after?{after:planned.after}:{})});
        }
        outputs.set(node.id,output);
      }
      if(referencedMembers.size) this.conversation.members=[...referencedMembers].slice(-4);
      const result=this.result('preview', newMembers.length ? `I will add ${newMembers.map(m=>m.name).join(', ')} to ${newMembers[0]!.groupName}. ${voiceText('ready')}` : voiceText('ready'));
      if (newMembers.length) result.newMembers = newMembers;
      result.actionId=parsed.actions[0]!.action.action as ActionId;
      result.data={kind:'plan',steps};
      const diffs:Record<string,number>={};
      for(const g of Object.values(state.groups)) { if(!groupIds.includes(g.id))continue;const before=ctx.state.groups[g.id]?balances(ctx.state,g.id):{}, after=balances(state,g.id); for(const [id,n] of Object.entries(after)) diffs[id]=safe(BigInt(n)-BigInt(before[id]??0)); }
      result.balanceChanges=diffs;
      result.preview={token,action:action('HELP',{}),at:ctx.now};
      if(!commands.length) { for(const effect of effects) await this.effect(effect); result.status='completed';delete result.preview;return result; }
      const workflow=commandSchema.parse({type:'Workflow',source:'ui',actor:ctx.actor,idempotencyKey:token,commands});
      const validated=createCommandHandler(this.runtime)(ctx.state,workflow); if(!validated.ok) throw new ActionIssue({code:validated.code,message:voiceText('engine')});
      this.pending={scopeGroup:ctx.groupId,scopeActor:ctx.actor,token,expectedLog:original,command:workflow,result:structuredClone(result),undo:undoActions.length===1?undoActions[0]:undefined,effects,groups:groupIds,expenses:expenseIds,actor:lastActor,learnedAliases:pendingLearnedAliases};
      return result;
    } catch(error) {
      const issue=error instanceof ActionIssue?error.issue:{code:'invalid-plan',message:voiceText('invalid')};
      const r=this.result(issue.code==='unsupported'?'unsupported':'clarification',issue.message); r.issues=[issue];
      if(error instanceof ActionIssue&&'choices' in error) r.choices=(error as ActionIssue & {choices:VoiceChoice[]}).choices;
      if(error instanceof ActionIssue&&'unknownMembers' in error) r.unknownMembers=(error as ActionIssue & {unknownMembers:UnknownMemberPrompt[]}).unknownMembers;
      this.conversation.clarification=issue.message; return r;
    }
  }
  async confirm(token:string):Promise<VoiceResult> {
    const prior=this.completed.get(token);if(prior) return structuredClone(prior);
    const running=this.inFlight.get(token);if(running) return running;
    const pending=this.pending;if(!pending||pending.token!==token)return this.result('cancelled',voiceText('empty'));
    const promise=(async()=>{
      try {
        const ctx=await this.context();if(ctx.groupId!==pending.scopeGroup||ctx.actor!==pending.scopeActor){this.pending=undefined;return this.result('stale',voiceText('stale'));}
        const saved=await this.store.execute(pending.command,{expectedVersion:0,expectedLog:pending.expectedLog});
        if(!saved.ok) {this.pending=undefined;return this.result(saved.code==='stale-version'?'stale':'invalid',voiceText(saved.code==='stale-version'?'stale':'engine'));}
        const result=structuredClone(pending.result);result.status='completed';result.response=voiceText('saved');delete result.preview;
        result.entities={expenseIds:pending.expenses,...(pending.groups.at(-1)?{groupId:pending.groups.at(-1)!}:{})};
        if(pending.expenses.length>1&&new Set(pending.groups).size===1)result.undo=action('UNDO_LAST_ACTION',{commandId:pending.token});
        if(pending.command.type==='Workflow'&&pending.command.commands.some(c=>c.type==='MarkPaid'))result.undo=action('UNDO_LAST_ACTION',{commandId:pending.token});
        if(pending.expenses.length===1) result.undo=action('REVERSE_EXPENSE',{expense:pending.expenses[0]!});
        if(pending.undo)result.undo=pending.undo;
        if(pending.expenses.length) this.conversation.expenseId=pending.expenses.at(-1)!;
        if(pending.groups.length) {this.conversation.groupId=pending.groups.at(-1)!;try{await this.effect({kind:'activate-group',groupId:pending.groups.at(-1)!,memberId:pending.actor});}catch{result.response=voiceText('effects');result.issues.push({code:'effect-failed',message:voiceText('effects')});}}
        for(const effect of pending.effects) {try{await this.effect(effect);}catch{result.issues.push({code:'effect-failed',message:voiceText('effects')});}}
        for(const item of pending.learnedAliases) {try{this.preferences().onLearnAlias?.(item.memberId, item.alias);}catch{}}
        this.conversation.previous=pending.result.actionId;this.pending=undefined;this.proposal=undefined;this.completed.set(token,structuredClone(result));if(this.completed.size>100)this.completed.delete(this.completed.keys().next().value!);return result;
      } finally {this.inFlight.delete(token);}
    })();this.inFlight.set(token,promise);return promise;
  }
}
import type { ActionId } from '../actions/schemas.js';
