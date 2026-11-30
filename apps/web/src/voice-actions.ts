import { VoiceActionEngine, action,type VoiceResult, type ExecutionResult } from '@splitvoice/shared';
import { t } from './locale.js';
import { actions,store,actionRuntime,settings } from './data.js';
import { ApiError,proxy } from './ai-client.js';
import { listSavedMembers, learnMemberAlias, normalizeNameKey, type SavedMember } from './members-db.js';
import {voiceStore} from './remote-store.js';

let cachedDirectory: SavedMember[] = [];
export async function refreshVoiceDirectory() {
  try { cachedDirectory = await listSavedMembers(); } catch { /* Optional in non-IndexedDB tests */ }
}
void refreshVoiceDirectory();

export const voice=new VoiceActionEngine(voiceStore,actionRuntime,()=>actions.context(),e=>actions.dispatchEffect(e),()=>{
  const learnedAliases: Record<string, string[]> = {};
  for (const s of cachedDirectory) {
    if (s.aliases?.length) learnedAliases[s.id] = s.aliases;
  }
  return {
    ...proxy.preferences(),
    previewFirst: true,
    savedMembers: cachedDirectory.map(m => ({ id: m.id, name: m.name, ...(m.aliases ? { aliases: m.aliases } : {}) })),
    learnedAliases,
    onLearnAlias: (memberId, alias) => {
      void actions.context().then(ctx => {
        const group = ctx.state.groups[ctx.groupId ?? ''];
        const member = group?.members.find(m => m.id === memberId);
        if (member) {
          void learnMemberAlias(member.name, alias).then(() => refreshVoiceDirectory());
        } else {
          const saved = cachedDirectory.find(s => normalizeNameKey(s.id) === normalizeNameKey(memberId));
          if (saved) void learnMemberAlias(saved.name, alias).then(() => refreshVoiceDirectory());
        }
      });
    },
  };
});
export function localControl(input:string):'confirm'|'cancel'|'undo'|'back'|'settings'|'help'|undefined {
 const s=input.trim().replace(/[.!?]$/,'').toLowerCase();
 if(/^(yes|yes[, ]*(confirm|save)( it)?|confirm|save( it)?)$|^(ஆம்|சரி|உறுதி|हाँ|haan|han)$/.test(s))return 'confirm';
 if(/^(no[, ]*)?cancel$|^(ரத்து|வேண்டாம்|रद्द|नहीं|nahi)$/.test(s))return 'cancel';
 if(/^(undo|undo that|மீட்டெடு|वापस करो)$/.test(s))return 'undo';
 if(/^(go back|back|பின்னால்|पीछे)$/.test(s))return 'back';
 if(/^(open settings|settings|அமைப்புகள்|सेटिंग्स)$/.test(s))return 'settings';
 if(/^(help|உதவி|मदद)$/.test(s))return 'help';
}
export async function submitVoice(input:string,signal:AbortSignal,onNormalized?:(text:string)=>void,resetContext=false):Promise<ExecutionResult|VoiceResult>{
 const control=localControl(input);
 if(control==='cancel'){voice.cancel();return actions.cancel();}
 if(control==='confirm'){const p=voice.pending?.token??actions.pendingResult?.preview?.token;return p?voice.pending?voice.confirm(p):actions.confirm(p):actions.report({code:'clarification',message:t('voiceNoPending')});}
 if(control==='undo'){voice.cancel();return voice.preview({schemaVersion:1,actions:[{id:'undo',dependsOn:[],action:{action:'UNDO_LAST_ACTION',params:{}}}],requiresClarification:false,missingFields:[],clarification:null},input);}
 if(control==='back'||control==='settings')return actions.prepare(action('NAVIGATE',{screen:control==='back'?'back':'settings'}));
 if(control==='help')return actions.prepare(action('HELP',{}));
 if(!proxy.config.intent.model)throw new ApiError('model-required');
 if(resetContext)voice.cancel();
 const source=voice.sourceFor(input),ctx=await actions.context();voice.invalidatePreview();actions.cancel();let reply;
 try{reply=await proxy.call('/interpret',{transcript:source,context:voice.minimalContext(ctx)},signal) as import('@splitvoice/shared').IntentResult & {normalizedInstruction:string};if(typeof reply.normalizedInstruction!=='string')throw new ApiError('invalid-response');}catch(error){
  try{await store.db.modelRuns.put({id:actionRuntime.key(),input:source,rawOutput:'',accepted:[],rejected:[{code:error instanceof ApiError?error.code:'invalid-response'}],latencyMs:proxy.last?.latencyMs??0,modelId:`${proxy.config.intent.provider}/${proxy.config.intent.model}`});}catch{/* Diagnostics must not block manual operations. */}
  throw error;
 }
 const fresh=await actions.context();if(fresh.groupId!==ctx.groupId||fresh.actor!==ctx.actor)throw new ApiError('context-changed');
 if(signal.aborted)throw new DOMException('Cancelled','AbortError');onNormalized?.(reply.normalizedInstruction);
 const result=await voice.preview(reply.raw,reply.normalizedInstruction);
 try{await store.db.modelRuns.put({id:actionRuntime.key(),input:source,rawOutput:JSON.stringify(reply.raw),accepted:result.status==='preview'||result.status==='completed'?[reply.raw]:[],rejected:result.issues,latencyMs:reply.latencyMs,modelId:`${reply.provider}/${reply.model}`});}catch{/* Financial persistence remains independent of diagnostic metadata. */}
 return result;
}
export async function saveAiPreferences(){await settings.put({key:'aiConfig',value:JSON.stringify(proxy.config)});}
