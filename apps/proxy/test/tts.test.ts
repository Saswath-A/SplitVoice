import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SarvamTts, detectTextLanguage, normalizeTtsLanguage } from '../src/tts.ts';
import type { Fetch } from '../src/types.ts';

test('SarvamTts normalizes languages, translates non-English replies, and sends bulbul:v3 payload', async () => {
  const calls: { url: string; body: Record<string, unknown>; headers: Headers }[] = [];
  const fake: Fetch = async (input, init) => {
    const url = String(input);
    const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
    calls.push({ url, body, headers: new Headers(init?.headers) });
    if (url.includes('generativelanguage.googleapis.com')) {
      return Response.json({
        candidates: [{ content: { parts: [{ text: JSON.stringify({ reply: 'தயவுசெய்து தொகையைச் சொல்லவும்.' }) }] } }],
      });
    }
    return Response.json({ audios: ['UklGRg=='] });
  };

  const tts = new SarvamTts('fake-sarvam-key', fake);
  const res = await tts.synthesize('Please specify the amount.', 'ta-IN', {
    config: { provider: 'gemini', model: 'gemini-3.5-flash-lite', format: 'json', timeoutMs: 5000 },
    key: 'fake-gemini-key',
  });

  assert.equal(res.language, 'ta-IN');
  assert.equal(res.spokenText, 'தயவுசெய்து தொகையைச் சொல்லவும்.');
  assert.equal(res.audioBase64, 'UklGRg==');
  assert.equal(calls.length, 2);
  assert.equal(calls[1]!.url, 'https://api.sarvam.ai/text-to-speech');
  assert.equal(calls[1]!.headers.get('api-subscription-key'), 'fake-sarvam-key');
  assert.equal(calls[1]!.body.model, 'bulbul:v3');
  assert.equal(calls[1]!.body.target_language_code, 'ta-IN');
});

test('SarvamTts detects Indic scripts and requires credentials', async () => {
  assert.equal(detectTextLanguage('राहुल ने 500 दिए'), 'hi-IN');
  assert.equal(detectTextLanguage('டின்னர் 600'), 'ta-IN');
  assert.equal(normalizeTtsLanguage('or-IN'), 'od-IN');
  const tts = new SarvamTts('');
  await assert.rejects(() => tts.synthesize('Hello', 'en-IN'), { code: 'credentials-required' });
});
