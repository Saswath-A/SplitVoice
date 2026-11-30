import {afterEach,expect,it,vi} from 'vitest';
import {MicrophoneRecorder} from './recorder.js';
afterEach(()=>vi.unstubAllGlobals());
function environment(){
 const stop=vi.fn(),stream={getTracks:()=>[{stop}]} as unknown as MediaStream;
 class Recorder {
  static instances:Recorder[]=[];static isTypeSupported=()=>true;state='inactive';mimeType='audio/webm';onstop:(()=>void)|undefined;onerror:(()=>void)|undefined;ondataavailable:((e:{data:Blob})=>void)|undefined;
  constructor(){Recorder.instances.push(this);}start(){this.state='recording';}stop(){this.state='inactive';this.ondataavailable?.({data:new Blob(['audio'])});this.onstop?.();}
 }
 vi.stubGlobal('navigator',{mediaDevices:{getUserMedia:vi.fn(async()=>stream)}});vi.stubGlobal('MediaRecorder',Recorder);
 return {stop,Recorder,stream};
}
it('stops tracks, emits audio once, and cancellation never emits audio',async()=>{
 const {stop,Recorder}=environment(),audio=vi.fn(),state=vi.fn();const recorder=new MicrophoneRecorder({onAudio:audio,onState:state,onError:vi.fn()});
 await recorder.start();await recorder.start();expect(Recorder.instances).toHaveLength(1);recorder.stop();expect(stop).toHaveBeenCalled();expect(audio).toHaveBeenCalledTimes(1);
 await recorder.start();recorder.cancel();expect(audio).toHaveBeenCalledTimes(1);expect(state).toHaveBeenLastCalledWith('idle');
});
it('releases a permission-delayed stream if cancelled before permission resolves',async()=>{
 const {stop,stream}=environment();let allow:(s:MediaStream)=>void=()=>{};vi.stubGlobal('navigator',{mediaDevices:{getUserMedia:()=>new Promise<MediaStream>(r=>allow=r)}});
 const audio=vi.fn(),recorder=new MicrophoneRecorder({onAudio:audio,onState:vi.fn(),onError:vi.fn()});const pending=recorder.start();recorder.cancel();allow(stream);await pending;expect(stop).toHaveBeenCalled();expect(audio).not.toHaveBeenCalled();
});
it('reports microphone denial and unsupported browsers without storing audio',async()=>{
 environment();vi.stubGlobal('navigator',{mediaDevices:{getUserMedia:async()=>{throw new DOMException('denied','NotAllowedError');}}});const error=vi.fn();const r=new MicrophoneRecorder({onAudio:vi.fn(),onState:vi.fn(),onError:error});await r.start();expect(error).toHaveBeenCalledWith('microphone-denied');
 vi.stubGlobal('navigator',{});await r.start();expect(error).toHaveBeenCalledWith('microphone-unsupported');
});
it('waits for final asynchronous audio before stopping microphone tracks',async()=>{
 const {stop,Recorder}=environment(),audio=vi.fn();
 Recorder.prototype.stop=function(){this.state='inactive';};
 const recorder=new MicrophoneRecorder({onAudio:audio,onState:vi.fn(),onError:vi.fn()});await recorder.start();recorder.stop();
 expect(stop).not.toHaveBeenCalled();expect(audio).not.toHaveBeenCalled();
 const instance=Recorder.instances[0]!;instance.ondataavailable?.({data:new Blob(['final audio frames'])});instance.onstop?.();
 expect(stop).toHaveBeenCalled();expect(audio).toHaveBeenCalledTimes(1);expect(await (audio.mock.calls[0]![0] as Blob).text()).toBe('final audio frames');
});
