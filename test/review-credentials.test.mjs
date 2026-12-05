import assert from 'node:assert/strict';
import test from 'node:test';
import { createRequire } from 'node:module';
const { readCredentials } = createRequire(import.meta.url)('../review-action/src/review-credentials.js');
const slots = { B: ['anthropic'],
  C: ['openai', 'command-code'] };
const bundle = (providers) => JSON.stringify({ schema_version: 1, providers });
const env = { LANE_B_KEY: 'anthropic-1\nanthropic-2', LANE_B_API_BASE: 'https://anthropic.example/v1/',
  LANE_C_KEY: bundle({ openai: 'openai-key', 'command-code': 'cc-key' }),
  LANE_C_API_BASE: bundle({ openai: 'https://openai.example/v1', 'command-code': 'https://cc.example/v1' }) };
test('provider credentials stay paired, nested keys are masked, legacy accounts are preserved', () => {
  const masked = [];
  const get = readCredentials(slots, env, (key) => masked.push(key));
  assert.deepEqual(get('B', 'anthropic').keys, ['anthropic-1', 'anthropic-2']);
  assert.equal(get('C', 'openai').apiKey, 'openai-key');
  assert.equal(get('C', 'command-code').baseUrl, 'https://cc.example/v1');
  assert.equal(get('C', 'anthropic'), undefined);
  assert.deepEqual(masked.sort(), ['anthropic-1', 'anthropic-2', 'cc-key', 'openai-key']);
});
test('bad bundles disable only the affected slot, without borrowing keys or echoing input', () => {
  for (const change of [
    { LANE_C_KEY: '{secret-never-print' },
    { LANE_C_KEY: 'secret-never-print' },
    { LANE_C_API_BASE: '' },
    { LANE_C_KEY: bundle({ openai: 'secret-never-print' }) },
    { LANE_C_API_BASE: bundle({ openai: 'https://wrong.example?key=secret-never-print', 'command-code': 'https://cc.example' }) },
    { LANE_C_KEY: JSON.stringify({ schema_version: 2, providers: { openai: 'secret-never-print', 'command-code': 'cc-key' } }) },
  ]) {
    const get = readCredentials(slots, { ...env, ...change });
    assert.equal(get('C', 'openai').invalid, true);
    assert.equal(get('C', 'openai').apiKey, undefined);
    assert.equal(get('C', 'command-code').apiKey, undefined);
    assert.equal(get('B', 'anthropic').apiKey, 'anthropic-1');
    assert.ok(!JSON.stringify(get('C', 'openai')).includes('secret-never-print'));
  }
  assert.equal(readCredentials({ C: ['command-code'] }, env)('C', 'command-code').invalid, true);
});
test('nested keys are masked even when the base bundle is malformed', () => {
  const masked = [];
  const get = readCredentials(slots, { ...env, LANE_C_API_BASE: '{bad' }, (key) => masked.push(key));
  assert.ok(masked.includes('openai-key') && masked.includes('cc-key'));
  assert.equal(get('C', 'openai').invalid, true);
});
test('bundle endpoints normalize surrounding whitespace before validation and SDK use', () => {
  const get = readCredentials(slots, { ...env, LANE_C_API_BASE: bundle({ openai: ' \nhttps://openai.example/v1/\r\n', 'command-code': 'https://cc.example/v1 ' }) });
  assert.equal(get('C', 'openai').baseUrl, 'https://openai.example/v1');
  assert.equal(get('C', 'command-code').baseUrl, 'https://cc.example/v1');
});
// NebulaLab's Lane B slot holds Anthropic and Google from 2026-12-05.
const geminiSlots = { B: ['anthropic', 'google'] };
const geminiEnv = { LANE_B_KEY: bundle({ anthropic: 'anthropic-key', google: 'google-key' }),
  LANE_B_API_BASE: bundle({ anthropic: 'https://api.anthropic.com/v1', google: 'https://generativelanguage.googleapis.com/v1beta' }) };
test('reads an anthropic+google bundle', () => {
  const masked = [];
  const get = readCredentials(geminiSlots, geminiEnv, (key) => masked.push(key));
  assert.equal(get('B', 'anthropic').apiKey, 'anthropic-key');
  assert.equal(get('B', 'anthropic').baseUrl, 'https://api.anthropic.com/v1');
  assert.equal(get('B', 'google').apiKey, 'google-key');
  assert.equal(get('B', 'google').baseUrl, 'https://generativelanguage.googleapis.com/v1beta');
  assert.deepEqual(masked.sort(), ['anthropic-key', 'google-key']);
});
test('a bundle missing google invalidates the whole slot', () => {
  for (const change of [
    { LANE_B_KEY: bundle({ anthropic: 'anthropic-key' }) },
    { LANE_B_API_BASE: bundle({ anthropic: 'https://api.anthropic.com/v1' }) },
    { LANE_B_KEY: 'anthropic-key' },
  ]) {
    const get = readCredentials(geminiSlots, { ...geminiEnv, ...change });
    for (const provider of ['anthropic', 'google']) {
      assert.equal(get('B', provider).invalid, true, provider);
      assert.equal(get('B', provider).apiKey, undefined, provider);
    }
  }
});
test('an absent bundle supplies no provider instead of borrowing another provider key', () => {
  const get = readCredentials(slots, { ...env, LANE_C_KEY: '', LANE_C_API_BASE: '' });
  assert.equal(get('C', 'openai').apiKey, undefined);
  assert.equal(get('C', 'command-code').apiKey, undefined);
});
