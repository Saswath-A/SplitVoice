import { proxy } from './ai-client.js';

export function detectReplyLanguage(
  userInput: string,
  sttDetectedLang: string | null | undefined,
): string {
  if (sttDetectedLang && /^[a-z]{2,3}-IN$/i.test(sttDetectedLang)) {
    return sttDetectedLang;
  }
  if (!proxy.config.stt.autoDetect && proxy.config.stt.language) {
    return proxy.config.stt.language;
  }
  if (/[\u0B80-\u0BFF]/.test(userInput)) return 'ta-IN';
  if (/[\u0900-\u097F]/.test(userInput)) return 'hi-IN';
  if (/[\u0C00-\u0C7F]/.test(userInput)) return 'te-IN';
  if (/[\u0C80-\u0CFF]/.test(userInput)) return 'kn-IN';
  if (/[\u0D00-\u0D7F]/.test(userInput)) return 'ml-IN';
  if (/[\u0980-\u09FF]/.test(userInput)) return 'bn-IN';
  if (/[\u0A80-\u0AFF]/.test(userInput)) return 'gu-IN';
  if (/[\u0A00-\u0A7F]/.test(userInput)) return 'pa-IN';
  return 'en-IN';
}

export function isBrowserTtsSupported(): boolean {
  return typeof window !== 'undefined' && 'speechSynthesis' in window && typeof SpeechSynthesisUtterance !== 'undefined';
}

export function unlockReplyAudio() {
  if (!isBrowserTtsSupported()) return;
  window.speechSynthesis.getVoices();
}

export function stopReplyAudio() {
  if (!isBrowserTtsSupported()) return;
  window.speechSynthesis.cancel();
}

function pickVoice(language: string): SpeechSynthesisVoice | undefined {
  const voices = window.speechSynthesis.getVoices();
  const target = language.toLowerCase();
  const prefix = target.split('-')[0] ?? 'en';
  return (
    voices.find(v => v.lang.toLowerCase() === target) ??
    voices.find(v => v.lang.toLowerCase().startsWith(`${prefix}-`) || v.lang.toLowerCase() === prefix) ??
    voices.find(v => v.lang.toLowerCase().startsWith('en'))
  );
}

export async function speakReply(
  text: string,
  language: string,
  signal?: AbortSignal,
): Promise<{ spokenText: string; language: string }> {
  if (!isBrowserTtsSupported()) {
    throw new Error('tts-unsupported');
  }
  stopReplyAudio();
  if (signal?.aborted) return { spokenText: text, language };

  const utterance = new SpeechSynthesisUtterance(text);
  utterance.lang = language;
  const voice = pickVoice(language);
  if (voice) utterance.voice = voice;
  utterance.rate = 1;

  await new Promise<void>((resolve, reject) => {
    const onAbort = () => {
      window.speechSynthesis.cancel();
      resolve();
    };
    if (signal) {
      if (signal.aborted) { onAbort(); return; }
      signal.addEventListener('abort', onAbort, { once: true });
    }
    utterance.onend = () => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    };
    utterance.onerror = event => {
      signal?.removeEventListener('abort', onAbort);
      if (event.error === 'canceled' || event.error === 'interrupted') resolve();
      else reject(new Error(event.error || 'tts-failed'));
    };
    window.speechSynthesis.speak(utterance);
  });

  return { spokenText: text, language };
}
