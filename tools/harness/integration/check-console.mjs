import {readFileSync} from 'node:fs';
import {checkConsole} from '../remote-evidence.mjs';
import assert from 'node:assert/strict';

const [file,mode,category='dv'] = process.argv.slice(2);
assert(file && ['enabled','disabled'].includes(mode), 'Provide the Xbox trace and enabled or disabled');
assert(['dv','sdr','hdr'].includes(category) && (mode!=='disabled'||category==='dv'), 'Invalid video category');
const lines = readFileSync(file,'utf8').trim().split(/\r?\n/);
assert(lines[0].endsWith(' cold-start') && lines.filter(l=>l.endsWith(' cold-start')).length===1);
assert(lines.every((l,i)=>/^\d+ /.test(l) && (!i || +l.split(' ')[0]>=+lines[i-1].split(' ')[0])));
console.log(JSON.stringify(checkConsole(lines,mode==='disabled',category),null,2));
