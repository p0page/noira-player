import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

test('Emby CLI isolates routes, credentials and manifest paths', { skip: process.platform !== 'win32' }, t => {
  const root = mkdtempSync(join(tmpdir(), 'noira-qa-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  for (const dir of ['.private', 'tools/harness', 'tools/quality-run'])
    mkdirSync(join(root, dir), { recursive: true });
  const cli = join(root, 'tools/emby.mjs');
  copyFileSync(new URL('../emby.mjs', import.meta.url), cli);
  const write = (path, data) => writeFileSync(join(root, path), data);
  write('tools/harness/emby-server.mjs', 'export const configPath = null, withServer = null;');
  const config = { serverUrl: 'https://one.invalid/emby', username: 'fixture', password: ' secret$ ' };
  const save = routes => write('.private/emby-qa.json', JSON.stringify({ ...config, routes }));
  const run = (args, expected) => {
    const { status, stdout, stderr } = spawnSync(process.execPath, [cli, ...args.split(' ')], { encoding: 'utf8' });
    assert.equal(status, expected, args);
    assert.doesNotMatch(stdout + stderr, /secret|fixture|invalid|server-body/i);
    return (stdout + stderr).replaceAll('\r', '');
  };
  write('tools/Test-NoiraHybridTransport.ps1', `
    Write-Output "server-body"
    if ($env:NOIRAPLAYER_QA_USERNAME -cne 'fixture' -or $env:NOIRAPLAYER_QA_PASSWORD -cne ' secret$ ') { exit 1 }
    if ($env:NOIRAPLAYER_QA_SERVER_URL -eq 'https://down.invalid') { throw 'server-body' }
    if ($env:NOIRAPLAYER_QA_SERVER_URL -notin @('https://one.invalid/emby','https://two.invalid')) { exit 1 }
  `);
  write('tools/quality-run/New-PrivateEmbyReferenceManifest.ps1', `
    param([string]$OutputPath)
    if ($env:NOIRAPLAYER_QA_SERVER_URL -ne 'https://two.invalid' -or
        $OutputPath -ne 'docs/qa/private/emby-reference-manifest.backup.local.json') { exit 1 }
  `);
  save();
  assert.match(run('qa', 0), /\[main\]/);
  save({ down: 'https://down.invalid', backup: 'https://two.invalid' });
  assert.equal(run('qa list', 0), 'main\ndown\nbackup\n');
  assert.match(run('qa manifest --route backup', 0), /backup\.local\.json/);
  assert.match(run('qa --route down', 1), /^\[down\] QA failed\.\n$/);
  const batch = run('qa --all', 1);
  for (const name of ['main', 'down', 'backup']) assert.ok(batch.includes('[' + name + ']'));
  for (const args of ['qa --route missing', 'qa --all --route backup', 'qa manifest --all', 'local --all'])
    run(args, 2);
  save({ backup: 'http://two.invalid' });
  run('qa --all', 1);
  write('.private/emby-qa.json', '{"password":"secret"');
  run('qa', 1);
});
