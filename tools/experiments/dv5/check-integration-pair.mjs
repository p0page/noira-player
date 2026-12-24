import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {checkDv5} from './integration-evidence.mjs';

function load(id) {
  assert.match(id, /^[a-f0-9]{32}$/);
  const file = new URL('../../../artifacts/harness/'+id+'.json', import.meta.url);
  const data = JSON.parse(readFileSync(file, 'utf8'));
  assert.equal(data.run, id);
  assert(data.selection, 'Missing selection');
  const files = new Map(data.files);
  const native = files.get('NoiraPlayer.Native.dll');
  assert.match(native, /^[a-f0-9]{64}$/i);
  const web = data.files.filter(([key])=>key.startsWith('WebCode/'));
  assert(web.length, 'Missing Web bundle');
  return {data,native,web};
}

assert.equal(process.argv.length,4,'Provide enabled attempt followed by disabled attempt');
const on = load(process.argv[2]), off = load(process.argv[3]);
assert.notEqual(on.data.run,off.data.run);
assert.equal(on.data.selection,off.data.selection,'Different media selection');
assert.notEqual(on.native,off.native,'Same native DLL in both attempts');
assert.deepEqual(on.web,off.web,'Web bundle changed between attempts');
const path = checkDv5(on.data);
assert.equal(checkDv5(off.data,true),'unsupported');
console.log('Verified enabled ('+path+') and disabled (unsupported) on the same selection and Web bundle.');
