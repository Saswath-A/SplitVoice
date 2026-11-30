import {createCommandHandler,type EventStore,type Result} from '@splitvoice/shared';
import {store,openEventStore} from './data.js';
import {proxy,ApiError} from './ai-client.js';

/** Server executes the engine; the existing IndexedDB transaction commits its verified receipt. */
export const voiceStore:EventStore={
 read:()=>store.read(),version:id=>store.version(id),exportJson:()=>store.exportJson(),importJson:(json,options)=>store.importJson(json,options),
 async execute(command,options){
  const events=await store.read();
  const receipt=await proxy.call('/execute',{command,events,options,confirmed:true}) as {result:Result;at:string};
  if(!receipt||typeof receipt.at!=='string'||!Number.isFinite(Date.parse(receipt.at))||!receipt.result||typeof receipt.result.ok!=='boolean')throw new ApiError('invalid-response');
  if(!receipt.result.ok)return {ok:false,code:'invalid-command'};
  const prepared=openEventStore((state,cmd)=>{
   const checked=createCommandHandler({now:()=>receipt.at,id:key=>`sv:${key}`})(state,cmd);
   // Reject modified receipts before any write. Reuse the one deterministic engine.
   return JSON.stringify(checked)===JSON.stringify(receipt.result)?checked:{ok:false,code:'invalid-command'};
  });
  try{return await prepared.execute(command,options);}finally{prepared.close();}
 },
};
