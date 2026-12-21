import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync, cpSync, unlinkSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkBoundaries } from './guard.mjs';
import { parseSync } from '../../src/NoiraPlayer.Web/node_modules/vite/dist/node/index.js';

const source = fileURLToPath(new URL('../../', import.meta.url));
const read = file => readFileSync(file, 'utf8');
const web = 'src/NoiraPlayer.Web/src/';
const native = 'src/NoiraPlayer.App/Web/NoiraWebBridge.cs';

test('isolated generation, compatibility, registration and source boundary', t => {
  const root = mkdtempSync(join(tmpdir(), 'noira-contracts-'));
  t.after(() => rmSync(root, {force:true, recursive:true}));
  for (const path of ['contracts','tools/contracts',native])
    cpSync(join(source, path), join(root, path), { recursive: true });
  const run = mode => execFileSync(process.execPath, ['tools/contracts/run.mjs',mode],
    { cwd: root, stdio:'pipe', encoding:'utf8' });
  const write = (path, value) => {
    mkdirSync(dirname(join(root,path)),{recursive:true});
    writeFileSync(join(root,path),value);
  };
  const rejects = pattern => assert.throws(() => run('check'), err => pattern.test(err.stderr));
  run('generate');
  const output = web + 'generated/bridge.generated.ts';
  const bytes = read(join(root, output));
  run('generate');
  assert.equal(read(join(root,output)),bytes);
  run('check');
  unlinkSync(join(root,output));
  rejects(/is stale/);
  write(output, bytes + '// manual');
  rejects(/is stale/);
  run('generate');
  write(output+'.orphan','');
  rejects(/Unexpected output/);
  unlinkSync(join(root, output+'.orphan'));
  const path = 'contracts/bridge/messages.schema.json';
  const original = read(join(root,path));
  const schema = JSON.parse(original);
  const defs = schema.$defs;
  defs.PlayPayload.required.push('subtitleStreamIndex');
  write(path,JSON.stringify(schema));
  rejects(/v1 field/);
  defs.PlayPayload.required.pop();
  defs.HostInputEvent.properties.command.enum.pop();
  write(path,JSON.stringify(schema));
  rejects(/v1 field/);
  write(path,original);
  const manifest = read(join(root,'contracts/manifest.json'));
  const changed = JSON.parse(manifest);
  changed.rpc['auth.bootstrap'][1] = 'PlayResult';
  write('contracts/manifest.json',JSON.stringify(changed));
  rejects(/v1 mapping/);
  write('contracts/manifest.json',manifest);
  const updated = JSON.parse(original);
  updated.$defs.PlayPayload.properties.future = {type:'string'};
  write(path,JSON.stringify(updated));
  rejects(/is stale/);
  run('generate');
  run('check');
  assert.match(read(join(root,output)),/future\?: string/);
  assert.match(read(join(root,'src/NoiraPlayer.Core/Generated/Bridge.g.cs')),/string\? Future/);
  const audit = () => checkBoundaries(root,{bridge: defs},parseSync);
  for (const bad of ['interface Alias { username:string; password:string; serverUrl:string }',
    'type PlayPayload = {}', 'type X = { body: { username:string; password:string; serverUrl:string } }',
    'window.chrome.webview.postMessage({})', "requestBridge<any>('unknown')"]) {
    write(web+'example.ts',bad);
    assert.throws(audit, /example.ts/);
  }
  write(web+'example.ts','interface LocalView { selectedMovie: string }');
  audit();
  write('src/NoiraPlayer.App/Bypass.cs','class Bypass { void Send() => host.PostWebMessageAsJson(raw); }');
  assert.throws(audit,/Bypass.cs/);
});
