import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(new URL('../scripts/set-lane-secret.ps1', import.meta.url));
// Outside CI a machine without pwsh skips these tests; in CI a missing pwsh fails them.
const skip = spawnSync('pwsh', ['-NoProfile', '-Command', 'exit 0']).status === 0 || process.env.CI
  ? false : 'pwsh is not installed';
// NebulaLab holds multiple Google and OpenAI accounts in B and C respectively.
const openSourceCallers = ['ptjworks/ci-central', 'ptjworks/NebulaLab-Docs', 'ptjworks/NebulaLab-Plugins',
  'ptjworks/resume-form-assistant-plugin', 'ptjworks/AI-Thesis-Polisher', 'ptjworks/tools', 'TshyGO/NebulaGraph-License-Service'];
const bundleFixture = readFileSync(fileURLToPath(new URL('./fixtures/command-code-bundle-config.json', import.meta.url)), 'utf8');

// -NonInteractive makes the key prompt fail at once, so a run that stops in Read-Host has passed
// every repository check. Errors print as "<command>|<message>" to avoid the wrapped error view.
// A stub gh records any attempt to write a secret.
function run(args, scriptPath = script) {
  const bin = mkdtempSync(join(tmpdir(), 'set-lane-secret-'));
  const marker = join(bin, 'gh-called');
  writeFileSync(join(bin, 'gh'), `#!/bin/sh\necho called > "${marker}"\nexit 1\n`, { mode: 0o755 });
  writeFileSync(join(bin, 'gh.cmd'), `@echo called > "${marker}"\r\n@exit /b 1\r\n`);
  const pathKey = Object.keys(process.env).find((key) => key.toUpperCase() === 'PATH') || 'PATH';
  const command = `try { & '${scriptPath}' ${args} } catch { [Console]::Error.WriteLine("$($_.InvocationInfo.MyCommand.Name)|$($_.Exception.Message)"); exit 1 }`;
  try {
    const result = spawnSync('pwsh', ['-NoProfile', '-NonInteractive', '-Command', command],
      { encoding: 'utf8', env: { ...process.env, [pathKey]: `${bin}${delimiter}${process.env[pathKey]}` } });
    return { status: result.status, output: `${result.stdout}${result.stderr}`, ghCalled: existsSync(marker) };
  } finally {
    rmSync(bin, { recursive: true, force: true });
  }
}

// A scratch tree shaped like the repository, so the script reads the configs placed beside its copy.
function withFixtureTree(configs, body) {
  const root = mkdtempSync(join(tmpdir(), 'set-lane-secret-tree-'));
  try {
    mkdirSync(join(root, 'scripts'));
    mkdirSync(join(root, 'review-action', 'config', 'repositories'), { recursive: true });
    copyFileSync(script, join(root, 'scripts', 'set-lane-secret.ps1'));
    for (const [name, text] of Object.entries(configs)) writeFileSync(join(root, 'review-action', 'config', 'repositories', `${name}.json`), text);
    return body(join(root, 'scripts', 'set-lane-secret.ps1'));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

test('Lane A and C refuse all eight multi-account slots before asking for a key', { skip }, () => {
  for (const lane of ['A', 'C']) {
    const result = run(`-Lane ${lane} -ApiBase https://lane.invalid/v1`);
    assert.notEqual(result.status, 0, lane);
    const targets = /one key per account in (.*) \(a multi-account slot\)/.exec(result.output);
    assert.deepEqual(targets?.[1].split(', ').sort(), [...openSourceCallers, 'TshyGO/NebulaLab'].sort(), lane);
    assert.doesNotMatch(result.output, /^Read-Host\|/m, lane);
    assert.equal(result.ghCalled, false, lane);
  }
});

test('the seven open-source Lane B Google slots still reach the key prompt', { skip }, () => {
  const names = openSourceCallers.map((name) => `'${name}'`).join(',');
  const result = run(`-Lane B -ApiBase https://google.invalid/v1beta -Repositories ${names}`);
  assert.doesNotMatch(result.output, /provider credential bundle|one key per account/);
  assert.match(result.output, /^Read-Host\|/m);
  assert.equal(result.ghCalled, false);
});

test('Lane B refuses any list containing the Google first-pass slot before asking for a key', { skip }, () => {
  for (const targets of [
    '',
    `-Repositories 'TshyGO/NebulaLab'`,
    `-Repositories 'TshyGO/NebulaLab','ptjworks/NebulaLab-Docs'`,
  ]) {
    const result = run(`-Lane B -ApiBase https://generativelanguage.googleapis.com/v1beta ${targets}`);
    assert.notEqual(result.status, 0, targets);
    assert.match(result.output, /one key per account in TshyGO\/NebulaLab \(a multi-account slot\)/, targets);
    assert.doesNotMatch(result.output, /^Read-Host\|/m, targets);
    assert.equal(result.ghCalled, false, targets);
  }
});

test('Google first-pass protection follows the resolved slot, with a lane-local slot preferred', { skip }, () => {
  const config = (lane) => JSON.stringify({ key_slots: { A: ['google'], B: ['opencode-go'], C: ['google'] },
    lanes: [{ id: lane, first_pass: { provider: 'google' } }] });
  withFixtureTree({ ptjworks__tools: config('B'), 'ptjworks__ci-central': config('C') }, (scriptPath) => {
    for (const [repo, protectedLane, plainLane] of [['tools', 'A', 'C'], ['ci-central', 'C', 'A']]) {
      const args = `-ApiBase https://google.invalid/v1beta -Repositories 'ptjworks/${repo}'`;
      const blocked = run(`-Lane ${protectedLane} ${args}`, scriptPath);
      const allowed = run(`-Lane ${plainLane} ${args}`, scriptPath);
      assert.match(blocked.output, /one key per account/);
      assert.match(allowed.output, /^Read-Host\|/m);
      assert.equal(blocked.ghCalled || allowed.ghCalled, false);
    }
  });
});

test('a two-provider bundle slot is refused, alone and next to a plain one', { skip }, () => {
  const bundled = JSON.stringify({ ...JSON.parse(bundleFixture), repository: 'ptjworks/NebulaLab-Docs' });
  const plain = JSON.stringify({ repository: 'ptjworks/tools', key_slots: { A: ['command-code'], B: ['command-code'], C: ['command-code'] } });
  withFixtureTree({ 'ptjworks__NebulaLab-Docs': bundled, ptjworks__tools: plain }, (scriptPath) => {
    for (const [args, reason] of [
      [`-Lane C -ApiBase https://cc.invalid/v1 -Repositories 'ptjworks/NebulaLab-Docs'`, /provider credential bundle in ptjworks\/NebulaLab-Docs\./],
      [`-Lane B -ApiBase https://go.invalid/v1 -Repositories 'ptjworks/tools','PTJWORKS/nebulalab-docs'`, /provider credential bundle in PTJWORKS\/nebulalab-docs\./],
    ]) {
      const result = run(args, scriptPath);
      assert.notEqual(result.status, 0, args);
      assert.match(result.output, reason, args);
      assert.doesNotMatch(result.output, /^Read-Host\|/m, args);
      assert.equal(result.ghCalled, false, args);
    }
    const plainLane = run(`-Lane A -ApiBase https://cc.invalid/v1 -Repositories 'ptjworks/tools'`, scriptPath);
    assert.match(plainLane.output, /^Read-Host\|/m);
    assert.equal(plainLane.ghCalled, false);
  });
});

test('a differently cased name still finds its config, and a target without a config is refused', { skip }, () => {
  for (const [args, reason] of [
    [`-Lane C -ApiBase https://cc.invalid/v1 -Repositories 'tshygo/nebulalab'`, /one key per account in tshygo\/nebulalab/],
    [`-Lane C -ApiBase https://cc.invalid/v1 -Repositories 'ptjworks/no-such-caller'`, /No central config .*ptjworks\/no-such-caller/],
    // The retired TshyGO copies were deleted: a config is found by owner/name only.
    [`-Lane A -ApiBase https://go.invalid/v1 -Repositories 'TshyGO/resume-form-assistant-plugin'`, /No central config .*TshyGO\/resume-form-assistant-plugin/],
  ]) {
    const result = run(args);
    assert.notEqual(result.status, 0, args);
    assert.match(result.output, reason, args);
    assert.doesNotMatch(result.output, /^Read-Host\|/m, args);
    assert.equal(result.ghCalled, false, args);
  }
});

test('plain Go, OpenAI and Anthropic slots each protect the other accounts', { skip }, () => {
  const config = JSON.stringify({ key_slots: { A: ['opencode-go'], B: ['openai'], C: ['anthropic'] } });
  withFixtureTree({ ptjworks__tools: config }, (scriptPath) => {
    for (const lane of ['A', 'B', 'C']) {
      const result = run(`-Lane ${lane} -ApiBase https://lane.invalid/v1 -Repositories 'PTJWORKS/tools'`, scriptPath);
      assert.notEqual(result.status, 0, lane);
      assert.match(result.output, /one key per account in PTJWORKS\/tools/, lane);
      assert.doesNotMatch(result.output, /^Read-Host\|/m, lane);
      assert.equal(result.ghCalled, false, lane);
    }
  });
});
