import {it,expect} from 'vitest';
import {ApiError} from './ai-client.js';
import {diagnose} from './ai-errors.js';
it('distinguishes Sarvam speech-model failures from Sarvam intent-model failures',()=>{
 const speech=diagnose(new ApiError('model-unavailable',400,{provider:'sarvam',stage:'transcription',model:'saaras:v3'}));
 expect(speech.fix).toContain('saaras:v4');
 const intent=diagnose(new ApiError('model-unavailable',400,{provider:'sarvam',stage:'test',model:'sarvam-105b'}));
 expect(intent.fix).not.toContain('saaras:v4');expect(intent.title).toContain('intent');
});
