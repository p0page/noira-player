// Summarise already captured trials. No addresses, paths or movie metadata.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {verifyTrial} from '../check-xbox-read.mjs';

const [plan,...runs] = process.argv.slice(2);
assert(plan && runs.length, 'Expected plans.json and one or more run folders');
const samples = JSON.parse(readFileSync(plan, 'utf8'));
const landings = new Map();
const reports = runs.map(folder => verifyTrial(samples,folder));
const round = n => +n.toFixed(1);
function median(values) {
  const sorted = [...values].sort((a,b)=>a-b);
  const i = Math.floor(sorted.length/2);
  return (sorted[i]+sorted[sorted.length-1-i])/2;
}
const rows = reports.map(r => {
  assert(/^[a-z0-9-]+$/i.test(r.label));
  const key = JSON.stringify([r.label,r.targets]);
  if(landings.has(key)) assert.deepEqual(r.first,landings.get(key),'changed landing PTS');
  else landings.set(key,r.first);
  const sorted = [...r.recovery].sort((a,b)=>a-b);
  const tail = r.afterMiB;
  return {
    revision:r.revision,clip:r.label,latency_ms:r.latency,rate_mbps:r.rate,cut_bytes:r.cut,pause_ms:r.pause,
    first_target_ticks:r.targets[0],seeks:sorted.length,first_seek_ms:r.recovery[0],
    median_ms:median(sorted),p95_ms:sorted[Math.ceil(.95*sorted.length)-1],max_ms:sorted.at(-1),
    burst_seek_ms:r.burstMs,merge_ms:r.mergeMs,first_progress_s:r.firstProgressSec,
    max_gap_ms:r.maxGap,extra_drops:r.drops,continuity:r.continuity,
    requests:r.requests,outcome:r.outcome,prepared:r.prepared,send_ms:r.sendMs,
    reserve_calls:r.reserveCalls,history_hits:r.historyHits,history_reused_MiB:r.historyMiB,
    history_at_hit_peak_MiB:r.historyPeakMiB,response_peak_MiB:r.bufferMiB,
    app_peak_MiB:r.appMiB,app_limit_MiB:r.limitMiB,private_peak_MiB:r.privateMiB,working_peak_MiB:r.workingMiB,
    app_middle20_MiB:tail.length===100?round(median(tail.slice(40,60))):null,
    app_last20_MiB:tail.length===100?round(median(tail.slice(-20))):null
  };
});
console.log(Object.keys(rows[0]).join(','));
for(const row of rows.sort((a,b)=>a.revision-b.revision || a.rate_mbps-b.rate_mbps || a.seeks-b.seeks))
  console.log(Object.values(row).join(','));
