import test from 'node:test';
import assert from 'node:assert/strict';
import { extractFields } from '../server/extract.js';

const samples = [
  ['PLACE OF BIRTH: SAMPLE CITY', 'SAMPLE CITY'],
  ['BIRTHPLACE: SAMPLE CITY', 'SAMPLE CITY'],
  ['PLACE OF BRITH: SAMPLE CITY', 'SAMPLE CITY'],
  ['PLACE 0F BIRTH: SAMPLE CITY', 'SAMPLE CITY'],
  ['BIRTH PLACE: SAMPLE CITY', 'SAMPLE CITY'],
  ['PLACE DE NAISSANCE: SAMPLE CITY', 'SAMPLE CITY'],
  ['LIEU DE NAISSANCE: SAMPLE CITY', 'SAMPLE CITY'],
  ['VILLE DE NAISSANCE: SAMPLE CITY', 'SAMPLE CITY'],
  ['LIEU DE NAISSANCE\nSAMPLE CITY', 'SAMPLE CITY'],
  ['PLACE OF BIRTH\nNATIONALITY\nSAMPLE CITY', 'SAMPLE CITY'],
];

for (const [input, expected] of samples) {
  test(`Extracts birthplace from: ${input}`, () => {
    const result = extractFields(input, 'passport');
    assert.equal(result.fields.placeOfBirth, expected);
  });
}

test('Returns null when birthplace is not present', () => {
  const result = extractFields('NAME: SAMPLE PERSON', 'passport');
  assert.equal(result.fields.placeOfBirth ?? null, null);
});
