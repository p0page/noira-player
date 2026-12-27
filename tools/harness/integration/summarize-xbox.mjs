// The collector passes diagnostics in memory. Never print source text or parsed rows.
import { readFileSync } from 'node:fs';
import { readAssistedDiagnostics } from '../release-evidence.mjs';
import { playbackTransitions, syncWindows } from './xbox-sync.mjs';

const [file,version,lower,mode]=process.argv.slice(2);
const pid=/^diagnostics-(\d+)\.log$/.exec(file)?.[1];
const lines=readFileSync(0,'utf8').trimEnd().split(/\r?\n/);
const first=lines[0].split(' ')[0];
const result=/^\d+$/.test(first)&&+first<+lower
  ? {stale:true} : {counts:readAssistedDiagnostics(lines,+pid,version,+lower)};
if(result.counts && mode==='sync') {
  result.sync=syncWindows(lines);
  result.transitions=playbackTransitions(lines);
}
if(result.stale||result.counts) console.log(JSON.stringify(result));
else process.exitCode=2;
