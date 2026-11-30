import {createCommandHandler,InMemoryEventStore,validateEventLog,commandSchema,intentRequest,parseIntent} from '@splitvoice/shared/server';
import {HttpIntentProvider} from './providers.ts';
import {ProviderError,type IntentRequest,type ProviderConfig,type Fetch} from './types.ts';

export const prototypeActions=new Set(['CREATE_GROUP','ADD_MEMBER','ADD_MEMBERS','CREATE_EXPENSE','UPDATE_EXPENSE','REVERSE_EXPENSE','CHANGE_PAYER','SET_MULTIPLE_PAYERS','SET_EQUAL_SPLIT','SET_EXACT_SPLIT','SET_PERCENTAGE_SPLIT','SET_SHARE_SPLIT','EXCLUDE_MEMBER','INCLUDE_MEMBER','SET_PARTICIPANTS','CHANGE_DESCRIPTION','CHANGE_EXPENSE_DATE','GET_GROUP_BALANCES','GET_MY_BALANCE','GET_MEMBER_BALANCE','GET_PAIRWISE_BALANCE','EXPLAIN_BALANCE','RECORD_SETTLEMENT','REVERSE_SETTLEMENT','LIST_EXPENSES','SEARCH_EXPENSES','LIST_GROUPS','LIST_MEMBERS','SWITCH_GROUP','SET_CURRENT_USER','UNDO_LAST_ACTION']);
export function prototypeRequest(transcript:string,context:Record<string,unknown>):IntentRequest{
 const canonical=intentRequest(transcript,context);
 // Filter the generated discriminated union itself, not just its descriptions.
 const root=canonical.schema as {properties?:{actions?:{items?:{properties?:{action?:{oneOf?:{properties?:{action?:{const?:string}}}[]}}}}}};
 const variants=root.properties?.actions?.items?.properties?.action;
 if(variants?.oneOf)variants.oneOf=variants.oneOf.filter(v=>prototypeActions.has(v.properties?.action?.const??''));
 canonical.actions=canonical.actions.filter(a=>prototypeActions.has(a.id));return canonical;
}
export async function interpret(transcript:string,context:Record<string,unknown>,config:ProviderConfig,key:string,fetcher:Fetch,signal:AbortSignal){
 const provider=new HttpIntentProvider(config,key,fetcher),normalization=await provider.normalize(transcript,context,signal);
 if(normalization.requiresClarification)return {raw:{schemaVersion:1,actions:[],missingFields:['instruction'],requiresClarification:true,clarification:normalization.reason},provider:config.provider,model:config.model,latencyMs:normalization.latencyMs,normalizedInstruction:normalization.text};
 const result=await provider.classify(prototypeRequest(normalization.text,context),signal),plan=parseIntent(result.raw);
 if(plan.actions.some(n=>!prototypeActions.has(String(n.action.action))))throw new ProviderError('invalid-response',502);
 return {...result,raw:plan,normalizedInstruction:normalization.text,latencyMs:result.latencyMs+normalization.latencyMs};
}
export function executeConfirmed(input:unknown){
 if(!input||typeof input!=='object'||Array.isArray(input))throw new ProviderError('invalid-request',400);
 const value=input as Record<string,unknown>;
 if(Object.keys(value).some(k=>!['command','events','options','confirmed'].includes(k))||value.confirmed!==true||!Array.isArray(value.events))throw new ProviderError('confirmation-required',400);
 const parsed=commandSchema.safeParse(value.command);if(!parsed.success||parsed.data.type!=='Workflow'||parsed.data.source!=='ui')throw new ProviderError('invalid-command',400);
 let validated:ReturnType<typeof validateEventLog>;try{validated=validateEventLog(JSON.stringify(value.events));}catch{throw new ProviderError('invalid-history',400);}
 const at=new Date().toISOString(),store=new InMemoryEventStore(createCommandHandler({now:()=>at,id:key=>`sv:${key}`}),validated.events);
 const duplicate=validated.events.filter(e=>e.idempotencyKey===parsed.data.idempotencyKey);if(duplicate.length)return {result:{ok:true as const,events:duplicate},at:duplicate[0]!.at};
 const options=value.options as {expectedVersion?:unknown;expectedLog?:unknown}|undefined;
 if(!options||options.expectedVersion!==0||typeof options.expectedLog!=='string'||options.expectedLog!==JSON.stringify(value.events))throw new ProviderError('stale-preview',409);
 const result=store.execute(parsed.data,{expectedVersion:0,expectedLog:JSON.stringify(validated.events)});
 // Nothing is saved on the server. The browser commits this receipt in its existing IndexedDB transaction.
 return {result,at};
}
