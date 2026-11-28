import { VoiceActionEngine, action,parseRupees,type VoiceResult, type ExecutionResult } from '@splitvoice/shared';
import { t } from './locale.js';
import { actions,store,actionRuntime,settings } from './data.js';
import { ApiError,intentProvider,proxy,intentRequest } from './ai-client.js';
export const voice=new VoiceActionEngine(store,actionRuntime,()=>actions.context(),e=>actions.dispatchEffect(e),()=>proxy.preferences());
export function localControl(input:string):'confirm'|'cancel'|'undo'|'back'|'settings'|'help'|undefined {
 const s=input.trim().replace(/[.!?]$/,'').toLowerCase();
 if(/^(yes[, ]*)?(confirm|save)$|^(ஆம்|சரி|உறுதி|हाँ|haan|han)$/.test(s))return 'confirm';
 if(/^(no[, ]*)?cancel$|^(ரத்து|வேண்டாம்|रद्द|नहीं|nahi)$/.test(s))return 'cancel';
 if(/^(undo|undo that|மீட்டெடு|वापस करो)$/.test(s))return 'undo';
 if(/^(go back|back|பின்னால்|पीछे)$/.test(s))return 'back';
 if(/^(open settings|settings|அமைப்புகள்|सेटिंग्स)$/.test(s))return 'settings';
 if(/^(help|உதவி|मदद)$/.test(s))return 'help';
}
export async function submitVoice(input:string,signal:AbortSignal):Promise<ExecutionResult|VoiceResult>{
 const control=localControl(input);
 if(control==='cancel'){voice.cancel();return actions.cancel();}
 if(control==='confirm'){const p=voice.pending?.token??actions.pendingResult?.preview?.token;return p?voice.pending?voice.confirm(p):actions.confirm(p):actions.report({code:'clarification',message:t('voiceNoPending')});}
 if(control==='undo'){const ctx=await actions.context(),last=[...voice.completed.entries()].at(-1);voice.cancel();return actions.prepare(last&&ctx.events.at(-1)?.idempotencyKey===last[0]&&last[1].undo?last[1].undo:action('UNDO_LAST_ACTION',{}));}
 if(control==='back'||control==='settings')return actions.prepare(action('NAVIGATE',{screen:control==='back'?'back':'settings'}));
 if(control==='help')return actions.prepare(action('HELP',{}));
 if(!proxy.config.intent.model)return actions.submit(input);
 const source=voice.sourceFor(input),ctx=await actions.context();voice.invalidatePreview();actions.cancel();let reply;
 try{reply=await intentProvider.classify(intentRequest(source,voice.minimalContext(ctx)),signal);}catch(error){
  try{await store.db.modelRuns.put({id:actionRuntime.key(),input:source,rawOutput:'',accepted:[],rejected:[{code:error instanceof ApiError?error.code:'invalid-response'}],latencyMs:proxy.last?.latencyMs??0,modelId:`${proxy.config.intent.provider}/${proxy.config.intent.model}`});}catch{/* Diagnostics must not block manual operations. */}
  throw error;
 }
 const fresh=await actions.context();if(fresh.groupId!==ctx.groupId||fresh.actor!==ctx.actor)throw new ApiError('context-changed');
 if(signal.aborted)throw new DOMException('Cancelled','AbortError');
 const result=await voice.preview(reply.raw,source);
 try{await store.db.modelRuns.put({id:actionRuntime.key(),input:source,rawOutput:JSON.stringify(reply.raw),accepted:result.status==='preview'||result.status==='completed'?[reply.raw]:[],rejected:result.issues,latencyMs:reply.latencyMs,modelId:`${reply.provider}/${reply.model}`});}catch{/* Financial persistence remains independent of diagnostic metadata. */}
 if(!proxy.config.previewFirst&&result.status==='preview'&&voice.pending){
  const pending=voice.pending,cmd=pending.command;
  if(cmd.type==='Workflow'&&cmd.commands.length===1&&cmd.commands[0]?.type==='CreateExpense'&&cmd.commands[0].groupId===ctx.groupId&&cmd.commands[0].total<=parseRupees(proxy.config.instantLimit))return voice.confirm(pending.token);
 }
 return result;
}
export async function saveAiPreferences(){await settings.put({key:'aiConfig',value:JSON.stringify(proxy.config)});}
