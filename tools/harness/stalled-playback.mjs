// Run against the isolated directory from run-native-headless-harness-smoke-test.ps1.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { execFile, execFileSync, spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

const root = process.argv[2];
const helper = join(root, 'native-helper/NativePlaybackGraphHeadlessSmokeTests.exe');
const media = readFileSync(join(root, 'samples/native-headless-av-smoke.mp4'));
const cut = Math.round(media.length / 3);
// Move video packet 30 and all later packets five seconds forward. This
// exercises the presentation timer and audio refill independent of network I/O.
const discontinuity=join(root,'samples','pts-gap-'+randomUUID()+'.mp4');
execFileSync('ffmpeg',['-v','error','-nostdin','-n','-i',join(root,'samples','native-headless-av-smoke.mp4'),
  '-stream_loop','1','-i',join(root,'samples','native-headless-av-smoke.mp4'),
  '-map','0:v:0','-map','1:a:0','-c','copy','-bsf:v',
  'setts=pts=PTS+gte(N\\,30)*5/TB:dts=DTS+gte(N\\,30)*5/TB',discontinuity],{windowsHide:true});
const stop=execFileSync(helper,['--stream-url',pathToFileURL(discontinuity).href,
  '--scenario','stall-stop','--duration-seconds','2'],{windowsHide:true,timeout:15000,encoding:'utf8'});
assert.match(stop,/unexpectedEof=0/);
assert.ok(Number(/commandMs=(\d+)/.exec(stop)?.[1])<1500);
console.log('pts-gap-stop',stop.trim());
const replay=execFileSync(helper,['--stream-url',pathToFileURL(discontinuity).href,
  '--scenario','paused-gap-seek','--duration-seconds','2'],{windowsHide:true,timeout:15000,encoding:'utf8'});
assert.match(replay,/gapWaits=[1-9]\d* gapFrames=0/);
assert.match(replay,/unexpectedEof=0/);
assert.ok(Number(/commandMs=(\d+)/.exec(replay)?.[1])<1500);
console.log('pts-gap-paused-seek',replay.trim());

// There is real, continuous audio throughout the five-second hole. A quick
// Stop response alone doesn't show that the renderer kept feeding it.
const crossing=spawnSync(helper,['--stream-url',pathToFileURL(discontinuity).href,
  '--scenario','playback','--duration-seconds','8'],{windowsHide:true,timeout:20000,
  env:{...process.env,NOIRA_LAB_SAMPLES:'1'},encoding:'utf8'});
assert.equal(crossing.status,0,'timestamp gap playback');
const snapshots=crossing.stderr.split(/\r?\n/).filter(s=>s.startsWith('labSample ')).map(line=>{
  const [,t,frames,,video,audio,queued]=line.split(' ').map(Number);
  return {t,frames,video,audio,queued};
});
const gap=snapshots.filter(x=>x.t>=1500&&x.t<=5500);
assert.ok(gap.length>=10&&gap.at(-1).t-gap[0].t>=3000);
assert.ok(gap.every((x,i)=>x.frames===gap[0].frames&&x.video>=9_000_000&&x.video<10_000_000&&x.queued>0&&(!i||x.audio>gap[i-1].audio)));
const progressMs=(gap.at(-1).audio-gap[0].audio)/10000;
assert.ok(Math.abs(progressMs-(gap.at(-1).t-gap[0].t))<250,'audio should follow elapsed time during the gap');
const landed=snapshots.at(-1);
assert.ok(landed.video>65_000_000&&landed.audio>65_000_000&&Math.abs(landed.video-landed.audio)<2_500_000);
console.log('pts-gap-cross',gap.length,landed.video,landed.audio);

for (const scenario of ['jitter', 'stall-seek', 'stall-stop', 'recover', 'permanent']) {
  const permanent = scenario === 'permanent';
  const command = scenario.startsWith('stall-');
  const offsets = [];
  let stalledAt;
  const server = createServer((req, res) => {
    const start = Number(/^bytes=(\d+)-$/.exec(req.headers.range)?.[1]);
    assert.equal(req.url, '/windows-media.mp4');
    if (!command || !offsets.length) assert.equal(start, offsets.length ? cut : 0);
    if (start) assert.equal(req.headers['if-range'], '"same"');
    offsets.push(start);
    res.writeHead(206, { 'Content-Range': 'bytes ' + start + '-' + (media.length-1) + '/' + media.length,
      'Content-Length': media.length-start, ETag: '"same"', 'Content-Type': 'video/mp4' });
    if (!start) {
      res.write(media.subarray(0, cut));
      stalledAt = Date.now();
      if (scenario === 'jitter') setTimeout(() => res.end(media.subarray(cut)), 1250);
    } else if (permanent) res.flushHeaders();
    else res.end(media.subarray(start));
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  try {
    const url = 'http://127.0.0.1:' + server.address().port + '/windows-media.mp4';
    const result = await new Promise(resolve => execFile(helper, [
      '--stream-url',url,'--scenario',command ? scenario : 'end-of-stream','--duration-seconds','34',
    ], { timeout: 39000, env: { ...process.env, NOIRAPLAYER_NATIVE_INSTRUMENTED_AVIO: '1' } },
    (err, stdout, stderr) => resolve({ code: err?.code ?? 0, stdout, stderr })));
    const ms = Date.now() - stalledAt;
    const fields = Object.fromEntries(result.stdout.trim().split(/\s+/).map(pair=>pair.split('=')));
    if (command) {
      console.log({scenario,offsets,fields,code:result.code});
      if(result.code) console.log(result.stderr.slice(-500));
      assert.equal(result.code, 0);
      assert.ok(+fields.commandMs < 1500);
      if (scenario === 'stall-seek') assert.ok(+fields.positionTicks > 40_000_000 && offsets.length > 1);
      else assert.equal(offsets.length, 1);
      continue;
    }
    const { renderedVideoFrames, submittedAudioFrames, playbackFailed, endOfStreamObserved, endOfStreamPositionTicks } = fields;
    console.log({ permanent, ms, offsets, code: result.code, renderedVideoFrames, submittedAudioFrames,
      playbackFailed, endOfStreamObserved, endOfStreamPositionTicks });
    if (permanent) assert.match(result.stderr, /Network media read timed out/);
    assert.equal(result.code, permanent ? 2 : 0);
    assert.equal(playbackFailed, permanent ? '1' : '0');
    assert.equal(endOfStreamObserved, permanent ? '0' : '1');
    if (scenario === 'jitter') {
      const gap=+fields.maxFrameGapMs, drops=+fields.droppedVideoFrames;
      console.log('measure '+JSON.stringify({gap,drops}));
      assert.equal(offsets.length, 1);
      assert.ok(Number.isFinite(gap) && gap>0 && Number.isInteger(drops) && drops>=0);
      assert.ok(+renderedVideoFrames > 170 && +submittedAudioFrames > 0);
    } else if (!permanent) {
      assert.ok(+renderedVideoFrames > 100 && +submittedAudioFrames > 150 && +endOfStreamPositionTicks >= 55_000_000);
      assert.equal(offsets.length, 2);
    } else assert.ok(ms < 30000 && offsets.length > 1);
  } finally {
    server.closeAllConnections();
    server.close();
  }
}
