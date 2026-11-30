import { describe, expect, it } from 'vitest';
import { parseVcfContacts } from './vcard.js';

describe('parseVcfContacts', () => {
  it('parses unique contacts and classifies vendors vs people', () => {
    const vcf = [
      'BEGIN:VCARD',
      'FN:Rahul Sharma',
      'TEL:+919876543210',
      'END:VCARD',
      'BEGIN:VCARD',
      'FN:Fresh Mart Grocery Store',
      'END:VCARD',
      'BEGIN:VCARD',
      'FN:Rahul Sharma',
      'END:VCARD',
    ].join('\n');

    const parsed = parseVcfContacts(vcf);
    expect(parsed).toEqual([
      { name: 'Rahul Sharma', phone: '+919876543210', kind: 'person' },
      { name: 'Fresh Mart Grocery Store', kind: 'vendor' },
    ]);
  });
});
