import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  parseNonNegativeInt,
  parsePositiveInt,
  readText,
  sanitizeDate,
  sanitizeUrl,
} from '../../src/sanitize.ts';

test('readText trims, caps at 300 chars, and falls back for non-strings', () => {
  assert.equal(readText('  hi  '), 'hi');
  assert.equal(readText('x'.repeat(500)).length, 300);
  assert.equal(readText(42, 'fb'), 'fb');
  assert.equal(readText('   ', 'fb'), 'fb');
  assert.equal(readText(undefined), '');
});

test('parsePositiveInt accepts only positive integers', () => {
  assert.equal(parsePositiveInt('5', 9), 5);
  for (const bad of [undefined, '', '0', '-1', '1.5', 'abc']) assert.equal(parsePositiveInt(bad, 9), 9);
});

test('parseNonNegativeInt treats 0 as a real value and blank as unset', () => {
  assert.equal(parseNonNegativeInt('0', 9), 0);
  assert.equal(parseNonNegativeInt('7', 9), 7);
  for (const bad of [undefined, '', '  ', '-1', '2.5', 'x']) assert.equal(parseNonNegativeInt(bad, 9), 9);
});

test('sanitizeUrl allows only credential-free https URLs', () => {
  assert.equal(sanitizeUrl('https://example.com/a.jpg'), 'https://example.com/a.jpg');
  for (const bad of [
    'http://example.com',
    'javascript:alert(1)',
    'data:text/html,hi',
    'https://user:pw@example.com',
    'https://user@example.com',
    'not a url',
    '',
    '   ',
    42,
    null,
  ]) {
    assert.equal(sanitizeUrl(bad), '', String(bad));
  }
  assert.equal(sanitizeUrl('nope', 'fb'), 'fb');
});

test('sanitizeDate normalizes ISO strings, seconds, ms, and rejects garbage', () => {
  const fb = '2000-01-01T00:00:00.000Z';
  assert.equal(sanitizeDate('2024-05-01T10:00:00Z', fb), '2024-05-01T10:00:00.000Z');
  assert.equal(sanitizeDate(1714557600, fb), '2024-05-01T10:00:00.000Z');
  assert.equal(sanitizeDate(1714557600000, fb), '2024-05-01T10:00:00.000Z');
  assert.equal(sanitizeDate('1714557600', fb), '2024-05-01T10:00:00.000Z');
  for (const bad of ['', '  ', 'garbage', 0, -5, Number.NaN, null, {}])
    assert.equal(sanitizeDate(bad, fb), fb);
});

test('sanitizeDate never throws on out-of-range values', () => {
  const fb = 'fallback';
  assert.equal(sanitizeDate(1e16, fb), fb);
  assert.equal(sanitizeDate('99999999999999', fb), fb);
  assert.equal(
    sanitizeDate('9999999999999', fb),
    '2286-11-20T17:46:39.999Z',
    'a 13-digit string is a valid ms epoch'
  );
});
