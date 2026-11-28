import {ApiError} from './ai-client.js';
import {t,type MessageKey} from './locale.js';
const failures:Record<string,[MessageKey,MessageKey]>={
 'normalization-changed-amount':['diagNormalizationTitle','diagNormalizationFix'],'stale-preview':['diagStaleTitle','diagStaleFix'],
 'stream-connection':['diagStreamTitle','diagStreamFix'],'stream-rejected':['diagStreamRejectedTitle','diagStreamRejectedFix'],'stream-interrupted':['diagStreamInterruptedTitle','diagStreamInterruptedFix'],'stream-incomplete':['diagStreamInterruptedTitle','diagStreamInterruptedFix'],'stream-active':['diagStreamActiveTitle','diagStreamActiveFix'],'stream-limit':['diagStreamLimitTitle','diagStreamLimitFix'],
 'empty-transcript':['studioEmptyTranscript','studioTranscriptHint'], 'proxy-incompatible':['diagProxyVersionTitle','diagProxyVersionFix'],
 'proxy-unavailable':['diagProxyTitle','diagProxyFix'], 'session-required':['diagSessionTitle','diagSessionFix'], 'csrf-rejected':['diagSessionTitle','diagSessionFix'],
 'origin-rejected':['diagOriginTitle','diagOriginFix'], 'invalid-key-format':['diagKeyFormatTitle','diagKeyFormatFix'], 'credentials-required':['diagMissingKeyTitle','diagMissingKeyFix'], 'invalid-credentials':['diagInvalidKeyTitle','diagInvalidKeyFix'],
 'permission-denied':['diagPermissionTitle','diagPermissionFix'], 'quota-exhausted':['diagQuotaTitle','diagQuotaFix'], 'rate-limited':['diagRateTitle','diagRateFix'],
 'model-required':['diagModelTitle','diagModelFix'], 'model-unavailable':['diagModelTitle','diagModelFix'], 'endpoint-not-found':['diagEndpointTitle','diagEndpointFix'],
 'unsupported-format':['diagFormatTitle','diagFormatFix'], 'untrusted-endpoint':['diagTrustedTitle','diagTrustedFix'], 'provider-rejected':['diagRejectedTitle','diagRejectedFix'],
 'provider-unavailable':['diagUnavailableTitle','diagUnavailableFix'], 'network-error':['diagNetworkTitle','diagNetworkFix'], 'timeout':['diagTimeoutTitle','diagTimeoutFix'],
 'invalid-audio':['diagAudioTitle','diagAudioFix'], 'empty-audio':['diagAudioTitle','diagAudioFix'], 'no-speech':['diagNoSpeechTitle','diagNoSpeechFix'],
 'request-too-large':['diagSizeTitle','diagSizeFix'], 'voice-disabled':['diagDisabledTitle','diagDisabledFix'], 'invalid-config':['diagConfigTitle','diagConfigFix'],
 'invalid-response':['diagResponseTitle','diagResponseFix'], 'response-too-large':['diagResponseTitle','diagResponseFix'], 'microphone-denied':['diagMicTitle','diagMicFix'],
 'microphone-unsupported':['diagBrowserTitle','diagBrowserFix'], 'microphone-failed':['diagBrowserTitle','diagBrowserFix'], 'context-changed':['diagContextTitle','diagContextFix'],
 'cancelled':['diagCancelledTitle','diagCancelledFix'],
};
export function diagnose(error:unknown){
 const failure=error instanceof ApiError?error:new ApiError('invalid-response');
 const [title,fix]=failure.code==='model-unavailable'&&failure.diagnostic?.provider==='sarvam'&&(failure.diagnostic?.stage==='transcription'||failure.diagnostic?.stage==='test'&&failure.diagnostic?.model?.startsWith('saaras:'))?['diagSpeechModelTitle','diagSpeechModelFix'] as const:failures[failure.code]??['diagUnknownTitle','diagUnknownFix'];
 return {title:t(title),fix:t(fix),code:failure.code,status:failure.status,diagnostic:failure.diagnostic};
}
