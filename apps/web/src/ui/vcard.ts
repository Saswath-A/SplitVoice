export type ParsedContact = {
  name: string;
  phone?: string;
  kind: 'person' | 'vendor';
};

const VENDOR_KEYWORDS = /\b(store|shop|mart|supermarket|dairy|bakery|cafe|restaurant|hotel|pharmacy|medical|kirana|traders|services|vendor)\b/i;

export function parseVcfContacts(vcfText: string): ParsedContact[] {
  const cards = vcfText.split(/BEGIN:VCARD/i).slice(1);
  const results: ParsedContact[] = [];
  const seen = new Set<string>();

  for (const card of cards) {
    const fnMatch = /^FN(?:;[^:]*)?:(.*)$/im.exec(card);
    const nMatch = /^N(?:;[^:]*)?:(.*)$/im.exec(card);
    const telMatch = /^TEL(?:;[^:]*)?:(.*)$/im.exec(card);
    const rawName = (fnMatch?.[1] ?? nMatch?.[1]?.split(';').filter(Boolean).reverse().join(' ') ?? '').trim();
    if (!rawName) continue;
    const key = rawName.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    results.push({
      name: rawName,
      ...(telMatch?.[1]?.trim() ? { phone: telMatch[1].trim() } : {}),
      kind: VENDOR_KEYWORDS.test(rawName) ? 'vendor' : 'person',
    });
  }
  return results;
}
