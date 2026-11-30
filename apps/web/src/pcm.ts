// Streaming box-filter resampler. Carries fractional sample weights across blocks.
export class Pcm16Encoder {
 private weight=0;private sum=0;private samples:number[]=[];
 constructor(private readonly rate:number,private readonly emit:(frame:ArrayBuffer)=>void){if(!Number.isFinite(rate)||rate<16000)throw new Error('invalid-sample-rate');}
 push(input:Float32Array){
  const ratio=this.rate/16000;
  for(const value of input){let remaining=1;while(remaining>1e-9){const part=Math.min(remaining,ratio-this.weight);this.sum+=(Number.isFinite(value)?Math.max(-1,Math.min(1,value)):0)*part;this.weight+=part;remaining-=part;
   if(this.weight>=ratio-1e-9){const sample=this.sum/ratio;this.samples.push(Math.round(sample*(sample<0?32768:32767)));this.weight=0;this.sum=0;if(this.samples.length===1600)this.flush();}
  }}
 }
 flush(){if(!this.samples.length)return;const frame=new ArrayBuffer(this.samples.length*2),view=new DataView(frame);this.samples.forEach((s,i)=>view.setInt16(i*2,s,true));this.samples=[];this.emit(frame);}
}
export function wav(pcm:ArrayBuffer){
 const header=new ArrayBuffer(44),view=new DataView(header),write=(offset:number,text:string)=>{for(let i=0;i<text.length;i++)view.setUint8(offset+i,text.charCodeAt(i));};
 write(0,'RIFF');view.setUint32(4,36+pcm.byteLength,true);write(8,'WAVE');write(12,'fmt ');view.setUint32(16,16,true);view.setUint16(20,1,true);view.setUint16(22,1,true);view.setUint32(24,16000,true);view.setUint32(28,32000,true);view.setUint16(32,2,true);view.setUint16(34,16,true);write(36,'data');view.setUint32(40,pcm.byteLength,true);
 return new Blob([header,pcm],{type:'audio/wav'});
}
export async function microphoneWav(blob:Blob){
 if(!/audio\/(webm|ogg|opus|mp4)/i.test(blob.type))return blob;
 const context=new AudioContext();
 try{
  const decoded=await context.decodeAudioData(await blob.arrayBuffer());if(decoded.duration>30||!decoded.length)throw new Error('invalid-audio');
  const mono=new Float32Array(decoded.length);for(let c=0;c<decoded.numberOfChannels;c++){const channel=decoded.getChannelData(c);for(let i=0;i<mono.length;i++)mono[i]!+=channel[i]!/decoded.numberOfChannels;}
  const frames:ArrayBuffer[]=[],encoder=new Pcm16Encoder(decoded.sampleRate,frame=>frames.push(frame));encoder.push(mono);encoder.flush();
  const bytes=new Uint8Array(frames.reduce((n,frame)=>n+frame.byteLength,0));let offset=0;for(const frame of frames){bytes.set(new Uint8Array(frame),offset);offset+=frame.byteLength;}return wav(bytes.buffer);
 }finally{await context.close();}
}
