// Local-only experiment. Use a pinned Emby lab clip, never a server token or a private URL.
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { readFileSync, writeFileSync, unlinkSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { lab, withServer } from '../../harness/emby-server.mjs';
import { network } from '../../harness/emby-network.mjs';
import { fileDigest } from '../../harness/emby-lab.mjs';

const exec = promisify(execFile);
const [dir, count, server, pin] = process.argv.slice(2);
const frames = Number(count);
const read = name => JSON.parse(readFileSync(join(lab, name), 'utf8'));
const check = (ok, stage) => { if (!ok) throw Error(stage); };
const sample = pin || read('catalog.local.json').samples.find(s => s.media.dv === 5)?.sample;
check(/^[A-F0-9]{64}$/.test(sample) && Number.isInteger(frames) && frames >= 8 && frames <= 2400, 'invalid pin or frame count');
const config = read(sample + '.local.json');
const file = join(lab, 'media', sample + '.mkv');
const uri = pathToFileURL(file).href;
check(config.sample === sample && await fileDigest(file) === sample, 'sample mismatch');
const reference = join(dir, randomUUID() + '.mp4');
const report = { sample, frames, emby: server === '1', pass: false, cases: [], comparisons: [] };
let remuxed = false;

async function run(input, output, mode, n = frames) {
  const start = performance.now();
  let raw;
  try {
    ({stdout: raw} = await exec(join(dir, 'probe.exe'), [input, String(n), output, mode], {
      windowsHide: true, timeout: 180000,
      env: {...process.env, NOIRAPLAYER_NATIVE_INSTRUMENTED_AVIO: '1'}
    }));
  } catch (error) {
    const reason = error.stdout?.match(/^(?:line=|winrt=|failure=).*/m)?.[0];
    throw Error([output, mode, reason ?? error.code ?? 'probe failed'].join(' '));
  }
  const rows = [...raw.matchAll(/^frame (-?\d+) ([0-9a-f]{16}) ([\d.]+) ([\d.]+) ([\d.]+)\r?$/gm)]
    .map(([, pts, hash, ...rgb]) => ({pts: Number(pts), hash, rgb: rgb.map(Number)}));
  check(rows.length === n, 'incomplete output');
  const stats = {output, mode, transport: raw.match(/transport=(\S+)/)?.[1] ?? 'source-reader',
    frames: n, elapsedMs: Math.round(performance.now() - start), unique: new Set(rows.map(x => x.hash)).size,
    black: rows.filter(x => x.rgb.every(v => v === 0)).length};
  report.cases.push(stats);
  console.log(stats.output, mode, stats.transport, 'frames', n, 'unique', stats.unique, 'all-zero', stats.black);
  if (mode === 'ffmpeg' || mode === 'shared' || mode === 'reference')
    check(stats.unique > 1 && stats.black < n, 'no changing picture');
  return {stats, rows};
}

function compare(base, candidate) {
  const a = base.rows, b = candidate.rows;
  const mismatches = a.filter((x, i) => x.hash !== b[i].hash ||
    x.rgb.some((v, k) => v !== b[i].rgb[k])).length;
  const maxDeltaTicks = Math.max(...a.map((x,i) =>
    Math.abs((x.pts - a[0].pts) - (b[i].pts - b[0].pts))));
  const result = {output: base.stats.output, against: candidate.stats.mode, mismatches, maxDeltaTicks};
  report.comparisons.push(result);
  console.log(result);
}

try {
  // Windows' reader uses MP4 for this control. Copy the exact video bitstream without re-encoding.
  try {
    await exec('ffmpeg', ['-v','error','-nostdin','-n','-i',file,'-map','0:v:0','-map_metadata','-1',
      '-map_chapters','-1','-c:v','copy','-bsf:v','setts=pts=PTS-STARTPTS:dts=DTS-STARTPTS',
      '-tag:v','dvh1','-strict','unofficial',reference], {windowsHide:true, timeout:60000});
    remuxed = true;
  } catch { throw Error('control remux failed'); }
  const base = {};
  for (const output of ['sdr','pq']) {
    base[output] = await run(uri, output, 'ffmpeg');
    compare(base[output], await run(reference, output, 'reference'));
  }
  const processShared = async upstream => {
    for (const output of ['sdr','pq']) {
      let shared;
      if (upstream) {
        const {playback, trace} = await network(upstream, {name:'clean',reader:'windows'},
          url => run(url, output, 'shared'));
        check(playback.stats.transport === 'windows-loopback-avio' && trace.bytes > 0 &&
          !trace.errors.length && trace.requests.length && trace.requests.every(r => r.status === 206),
          'Emby transport not verified');
        shared = playback;
        shared.stats.range206 = trace.requests.length;
        shared.stats.bytes = trace.bytes;
      } else shared = await run(uri, output, 'shared');
      compare(base[output], shared);
    }
  };
  if (report.emby) await withServer(config, processShared);
  else await processShared(null);

  const controls = 8;
  for (const mode of ['missing-rpu','missing-time']) {
    const {rows} = await run(uri, 'sdr', mode, controls);
    check(rows.some((x,i) => x.hash !== base.sdr.rows[i].hash), 'insensitive to ' + mode);
  }
  const zero = pathToFileURL(reference).href;
  const raw = await run(zero, 'sdr', 'raw-time', controls);
  const shifted = await run(zero, 'sdr', 'ffmpeg', controls);
  check(raw.rows[0].pts === 0 && shifted.rows[0].pts === 0, 'zero timestamp control unavailable');
  report.zeroTime = {rawMatches: raw.rows[0].hash === base.sdr.rows[0].hash,
    shiftedMatches: shifted.rows[0].hash === base.sdr.rows[0].hash};
  check(report.zeroTime.shiftedMatches, 'first picture mismatch');
  check(report.comparisons.every(c => c.mismatches === 0 && c.maxDeltaTicks <= 10000), 'comparison mismatch');
  check(await fileDigest(file) === sample, 'source changed');
  report.pass = true;
} finally {
  if (remuxed) unlinkSync(reference);
  writeFileSync(join(dir,'summary.local.json'), JSON.stringify(report,null,2), {flag:'wx'});
}
