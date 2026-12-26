// .private/emby-qa.json: { "serverUrl": "https://main.example/emby", "username": "...",
//   "password": "...", "routes": { "backup": "https://backup.example/emby" } }
// Each route receives the same credentials. Only add trusted addresses for this account.
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { configPath, withServer } from './harness/emby-server.mjs';

const root = new URL('../', import.meta.url);
const usage = 'Usage: node tools/emby.mjs qa [check|manifest] [--route NAME] | qa --all | qa list | local [check]';
const valid = value => typeof value === 'string' && value.trim() && !value.includes('\0');

function readAccount() {
  const file = new URL('.private/emby-qa.json', root);
  const { serverUrl, username, password, routes = {} } = JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
  if (!valid(username) || !valid(password) || !routes || typeof routes !== 'object' || Array.isArray(routes)) throw Error();
  const lines = new Map();
  if (serverUrl !== undefined) lines.set('main', serverUrl);
  for (const [name, url] of Object.entries(routes)) {
    if (!/^[a-z0-9][a-z0-9_-]{0,39}$/.test(name) || lines.has(name)) throw Error();
    lines.set(name, url);
  }
  if (!lines.size) throw Error();
  for (const address of lines.values()) {
    if (!valid(address) || !/^https:\/\//i.test(address) || /[\s\\?#]/.test(address)) throw Error();
    const url = new URL(address);
    if (url.username || url.password) throw Error();
  }
  return { username, password, lines };
}

function runQa({ username, password, lines }, route, manifest) {
  const script = manifest ? 'tools/quality-run/New-PrivateEmbyReferenceManifest.ps1' : 'tools/Test-NoiraHybridTransport.ps1';
  const suffix = route === 'main' ? '' : '.' + route;
  const output = 'docs/qa/private/emby-reference-manifest' + suffix + '.local.json';
  const args = ['-NoProfile', '-NonInteractive', '-File', script];
  if (manifest) args.push('-OutputPath', output);
  const result = spawnSync('pwsh.exe', args, {
    cwd: root, windowsHide: true, stdio: 'ignore',
    env: { ...process.env, NOIRAPLAYER_QA_SERVER_URL: lines.get(route),
      NOIRAPLAYER_QA_USERNAME: username, NOIRAPLAYER_QA_PASSWORD: password }
  });
  // Never forward PowerShell output, which may contain private URLs or response bodies.
  if (result.status !== 0) {
    console.error('[' + route + '] ' + (result.error ? 'Cannot start PowerShell 7.' : 'QA failed.'));
    return false;
  }
  console.log('[' + route + '] ' + (manifest ? 'Wrote ' + output : 'QA login and metadata probe OK.'));
  return true;
}

async function main() {
  let args;
  try {
    args = parseArgs({ allowPositionals: true, options: { route: { type: 'string', multiple: true }, all: { type: 'boolean' } } });
  } catch { return 2; }
  const [server, action = 'check', ...extra] = args.positionals;
  const { route: routes = [], all } = args.values;
  if (routes.length > 1) return 2;
  const [route] = routes;
  if (extra.length || (all && (route !== undefined || action !== 'check'))) return 2;
  if (server === 'local' && action === 'check' && route === undefined && !all) {
    try {
      await withServer(JSON.parse(readFileSync(configPath)), () => {});
      console.log('Local Emby login and static Range OK.');
      return 0;
    } catch {
      console.error('Local Emby check failed. Check the lab setup and port.');
      return 1;
    }
  }
  if (server !== 'qa' || !['check', 'manifest', 'list'].includes(action)) return 2;
  if (action === 'list' && route !== undefined) return 2;
  let account;
  try { account = readAccount(); }
  catch {
    console.error('Check .private/emby-qa.json: username, password and trusted HTTPS routes (main = serverUrl).');
    return 1;
  }
  if (action === 'list') {
    console.log([...account.lines.keys()].join('\n'));
    return 0;
  }
  const selected = all ? [...account.lines.keys()] : [route ?? 'main'];
  if (!selected.every(name => account.lines.has(name))) {
    console.error('Unknown or missing route. Select a configured alias with --route NAME.');
    return 2;
  }
  let status = 0;
  for (const name of selected) {
    if (!runQa(account, name, action === 'manifest')) status = 1;
  }
  return status;
}

process.exitCode = await main();
if (process.exitCode === 2) console.error(usage);
