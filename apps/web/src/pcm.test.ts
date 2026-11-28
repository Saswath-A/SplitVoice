import {expect,it} from 'vitest';
import {Pcm16Encoder,wav} from './pcm.js';
import {LiveTranscript} from './live-transcriber.js';
it('resamples actual 48 kHz audio to bounded 100 ms little-endian PCM16 frames',()=>{
 const frames:ArrayBuffer[]=[],encoder=new Pcm16Encoder(48000,f=>frames.push(f));
 for(let i=0;i<48000;i+=128)encoder.push(new Float32Array(Math.min(128,48000-i)).fill(.5));encoder.flush();
 expect(frames).toHaveLength(10);expect(frames.every(f=>f.byteLength===3200)).toBe(true);expect(new DataView(frames[0]!).getInt16(0,true)).toBe(16384);
});
it('preserves fractional resampling across worklet blocks and clips invalid input',()=>{
 const frames:ArrayBuffer[]=[],encoder=new Pcm16Encoder(44100,f=>frames.push(f));
 for(let i=0;i<44100;i+=128)encoder.push(new Float32Array(Math.min(128,44100-i)).fill(-2));encoder.flush();
 expect(frames.reduce((n,f)=>n+f.byteLength,0)).toBe(32000);expect(new DataView(frames[0]!).getInt16(0,true)).toBe(-32768);
});
it('writes a valid mono 16 kHz 16-bit WAV header and exact PCM payload',async()=>{
 const audio=wav(new Uint8Array([0,128,255,127]).buffer),bytes=await audio.arrayBuffer(),v=new DataView(bytes);
 expect(audio.type).toBe('audio/wav');expect(new TextDecoder().decode(bytes.slice(0,4))).toBe('RIFF');expect(v.getUint32(4,true)).toBe(40);expect(v.getUint32(24,true)).toBe(16000);expect(v.getUint16(22,true)).toBe(1);expect(v.getUint16(34,true)).toBe(16);expect(v.getUint32(40,true)).toBe(4);expect(v.getInt16(44,true)).toBe(-32768);
});
it('replaces partials, deduplicates finals, orders turns and never finalizes unfinished words',()=>{
 const transcript=new LiveTranscript();expect(transcript.update(0,'I paid',false)).toBe('I paid');expect(transcript.update(0,'I paid 900',false)).toBe('I paid 900');expect(transcript.pending).toBe(true);
 transcript.update(0,'I paid 900 for dinner.',true);transcript.update(1,'Split',false);expect(transcript.finalized).toBe('I paid 900 for dinner.');
 transcript.update(0,'I paid 900 for dinner.',true);transcript.update(0,'old words',false);transcript.update(1,'Split equally.',true);expect(transcript.text).toBe('I paid 900 for dinner. Split equally.');expect(transcript.pending).toBe(false);
});
