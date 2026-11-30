import { providerFetch, readProviderJson, HttpIntentProvider } from './providers.ts';
import { ProviderError, type Fetch, type ProviderConfig } from './types.ts';

const SUPPORTED_TTS_LANGUAGES = new Set([
  'en-IN', 'hi-IN', 'ta-IN', 'te-IN', 'kn-IN', 'ml-IN', 'mr-IN', 'gu-IN', 'bn-IN', 'pa-IN', 'od-IN',
]);

const LANGUAGE_NAMES: Record<string, string> = {
  'en-IN': 'Indian English',
  'hi-IN': 'Hindi (Devanagari)',
  'ta-IN': 'Tamil (Tamil script)',
  'te-IN': 'Telugu',
  'kn-IN': 'Kannada',
  'ml-IN': 'Malayalam',
  'mr-IN': 'Marathi',
  'gu-IN': 'Gujarati',
  'bn-IN': 'Bengali',
  'pa-IN': 'Punjabi',
  'od-IN': 'Odia',
};

export function normalizeTtsLanguage(lang?: string): string {
  if (!lang) return 'en-IN';
  const trimmed = lang.trim();
  if (trimmed === 'or-IN') return 'od-IN';
  if (SUPPORTED_TTS_LANGUAGES.has(trimmed)) return trimmed;
  return 'en-IN';
}

export function detectTextLanguage(text: string): string | undefined {
  if (/[\u0B80-\u0BFF]/.test(text)) return 'ta-IN';
  if (/[\u0900-\u097F]/.test(text)) return 'hi-IN';
  if (/[\u0C00-\u0C7F]/.test(text)) return 'te-IN';
  if (/[\u0C80-\u0CFF]/.test(text)) return 'kn-IN';
  if (/[\u0D00-\u0D7F]/.test(text)) return 'ml-IN';
  if (/[\u0980-\u09FF]/.test(text)) return 'bn-IN';
  if (/[\u0A80-\u0AFF]/.test(text)) return 'gu-IN';
  if (/[\u0A00-\u0A7F]/.test(text)) return 'pa-IN';
  if (/[\u0B00-\u0B7F]/.test(text)) return 'od-IN';
  return undefined;
}

async function translateReplyForSpeech(
  text: string,
  targetLang: string,
  intentConfig: ProviderConfig,
  intentKey: string,
  fetcher: Fetch,
  signal?: AbortSignal,
): Promise<string> {
  if (targetLang === 'en-IN' || !intentConfig.model || !intentKey) return text;
  if (detectTextLanguage(text) === targetLang) return text;

  try {
    const provider = new HttpIntentProvider(intentConfig, intentKey, fetcher);
    const schema = {
      type: 'object',
      properties: { reply: { type: 'string' } },
      required: ['reply'],
      additionalProperties: false,
    };
    const instructions = `Translate this short assistant message into natural spoken ${LANGUAGE_NAMES[targetLang] ?? targetLang}. Preserve all numbers, rupee amounts, and person/group names accurately. Return JSON with only {"reply":"..."}.`;
    const result = await provider.complete({ transcript: text, context: {}, schema, actions: [] }, signal, instructions);
    const raw = result.raw as { reply?: unknown };
    if (typeof raw?.reply === 'string' && raw.reply.trim() && raw.reply.length <= 1000) {
      return raw.reply.trim();
    }
  } catch {
    // Fall back to original English text if translation fails so TTS still speaks.
  }
  return text;
}

export class SarvamTts {
  key: string;
  fetcher: Fetch;
  constructor(key: string, fetcher: Fetch = fetch) {
    this.key = key;
    this.fetcher = fetcher;
  }

  async synthesize(
    text: string,
    language: string | undefined,
    intent?: { config: ProviderConfig; key: string },
    signal?: AbortSignal,
  ): Promise<{ audioBase64: string; mimeType: string; spokenText: string; language: string; latencyMs: number }> {
    if (!this.key) throw new ProviderError('credentials-required', 401);
    const clean = text.trim();
    if (!clean || clean.length > 1000) throw new ProviderError('invalid-request', 400);

    const started = Date.now();
    let targetLang = normalizeTtsLanguage(language);
    let spokenText = clean;

    if (targetLang !== 'en-IN' && intent) {
      spokenText = await translateReplyForSpeech(clean, targetLang, intent.config, intent.key, this.fetcher, signal);
      if (spokenText === clean && !detectTextLanguage(clean)) {
        targetLang = 'en-IN';
      }
    }

    const response = await providerFetch(
      'https://api.sarvam.ai/text-to-speech',
      {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'api-subscription-key': this.key,
        },
        body: JSON.stringify({
          text: spokenText.slice(0, 500),
          target_language_code: targetLang,
          model: 'bulbul:v3',
          speaker: 'shubh',
        }),
      },
      20000,
      signal,
      this.fetcher,
    );

    const data = (await readProviderJson(response, signal)) as { audios?: unknown };
    const audioBase64 = Array.isArray(data.audios) && typeof data.audios[0] === 'string' ? data.audios[0] : '';
    if (!audioBase64) throw new ProviderError('invalid-response', 502);

    return {
      audioBase64,
      mimeType: 'audio/wav',
      spokenText,
      language: targetLang,
      latencyMs: Date.now() - started,
    };
  }
}
