// Simulate a drained connection followed by missing audio packets. Counting
// PCM alone makes both reported clocks agree while the sound is still early.
import assert from 'node:assert/strict';
import {labPresentation,summarizePresentation} from './presentation-timing.mjs';
import {execFile, execFileSync} from 'node:child_process';
import {once} from 'node:events';
import {readFileSync} from 'node:fs';
import {createServer} from 'node:http';
import {join} from 'node:path';
import {promisify} from 'node:util';
import {displayEvidence} from './display-evidence.mjs';

const root = process.argv[2];
const helper = join(root, 'native-helper/NativePlaybackGraphHeadlessSmokeTests.exe');
const file = join(root, 'samples/audio-gap.mkv');
const gapMs = Number(process.argv[3] ?? 1500);
assert.ok([0, 500, 1500, 10000].includes(gapMs));
const duration = 7 + gapMs / 1000;
// Each PCM packet spans 20 ms. Keep video intact across the gap at 2 s.
execFileSync('ffmpeg', ['-nostdin','-v','error','-y','-f','lavfi','-i','testsrc2=s=480x270:r=24',
  '-f','lavfi','-i','anullsrc=r=48000:cl=stereo','-t',String(duration),'-c:v','libx264',
  '-preset','ultrafast','-threads:v','1','-g','24','-b:v','12M','-minrate','12M','-maxrate','12M',
  '-bufsize','1M','-x264-params','nal-hrd=cbr','-c:a','pcm_s16le',
  '-af',"asetnsamples=n=960:p=0,aselect='not(between(n,100,"+(99+gapMs/20)+"))'",file]);
const {packets} = JSON.parse(execFileSync('ffprobe',['-v','error','-select_streams','a:0',
  '-show_entries','packet=pts_time,pos','-of','json',file]));
assert.equal(+packets[100].pts_time, 2 + gapMs / 1000);
const cut = +packets[95].pos;
const bytes = readFileSync(file);
let stalled = false;
const server = createServer((req,res)=>{
  const offset = Number(/^bytes=(\d+)-$/.exec(req.headers.range)?.[1]);
  res.writeHead(206, {'Content-Range':'bytes '+offset+'-'+(bytes.length-1)+'/'+bytes.length,
    'Content-Length':bytes.length-offset, ETag:'"stable"', 'Content-Type':'video/x-matroska'});
  if (offset || stalled) return res.end(bytes.subarray(offset));
  stalled = true;
  res.write(bytes.subarray(0,cut));
  setTimeout(()=>res.end(bytes.subarray(cut)),3100);
});
server.listen(0,'127.0.0.1');
await once(server,'listening');
async function checkRecovery(delayMs) {
  stalled = false;
  const url = 'http://127.0.0.1:'+server.address().port+'/windows-media.mp4';
  const {stdout,stderr} = await promisify(execFile)(helper,[
    '--stream-url',url,'--scenario','playback','--duration-seconds','10',
    ...(delayMs ? ['--audio-delay-ms',String(delayMs)] : [])
  ],{timeout:20000,env:{...process.env,NOIRAPLAYER_NATIVE_INSTRUMENTED_AVIO:'1',NOIRA_LAB_SAMPLES:'1'}});
  const fields = Object.fromEntries(stdout.trim().split(/\s+/).map(t=>t.split('=')));
  const samples = [];
  for(const line of stderr.split(/\r?\n/)) {
    if(!line.startsWith('labSample ')) {
      labPresentation(line,samples.at(-1));
      continue;
    }
    const [ms,frames,drops,v,a,queued] = line.split(' ').slice(1).map(Number);
    samples.push({ms,frames,drops,video:v/10000,audio:a/10000,queued});
  }

  assert.ok(stalled && +fields.maxFrameGapMs > 500);
  assert.equal(fields.playbackFailed,'0');
  assert.equal(fields.playbackTransportProvider,'windows-loopback-avio');
  // Check against the source timeline as well as relative drift. A stale
  // audio clock can fool a relative check for the entire rest of the clip.
  assert.ok(samples.some(s=>s.audio > 500 && s.audio < 2000));
  const tail = samples.filter(s=>s.queued && s.audio >= gapMs+3500 && s.audio < gapMs+6500);
  assert.ok(tail.length >= 6 && tail.at(-1).video - tail[0].video >= 1500);
  const last = samples.at(-1);
  // The video timestamp can advance before Present succeeds. Require actual
  // frame presentations through both halves of recovery and up to the end.
  const middle = tail[Math.floor(tail.length / 2)];
  assert.ok(tail[0].frames < middle.frames && middle.frames < tail.at(-1).frames);
  assert.ok(last.frames > tail.at(-1).frames);
  // The zero-delay run is still mandatory. For the extra runs, check the
  // applied value separately and compare raw clocks to the requested target.
  if (delayMs) {
    const applied=new Map(stderr.split(/\r?\n/).filter(l=>l.startsWith('labDelay ')).map(line=>
      line.split(' ').slice(1).map(Number)));
    for(const sample of tail) assert.equal(applied.get(sample.ms),delayMs*10000);
  }
  assert.ok(tail.every(s=>(s.delayMs??0)===delayMs));
  const residuals=tail.map(s=>s.audio-s.video+delayMs);
  const worstMs=Math.max(...residuals.map(Math.abs));
  const sorted=residuals.slice().sort((a,b)=>a-b);
  const medianMs=(sorted[(sorted.length-1)>>1]+sorted[sorted.length>>1])/2;
  const presentation=summarizePresentation(tail);
  assert.ok(presentation?.submitted>0, 'no presentation telemetry after recovery');
  assert.equal(presentation.appliedDelayMs,delayMs);
  const early=samples.filter(s=>s.queued&&s.audio>=gapMs+2000&&s.audio<gapMs+3500);
  const earlyWorstMs=early.length?Math.max(...early.map(s=>Math.abs(s.audio-s.video+(s.delayMs??0)))):null;
  console.log(JSON.stringify({gapMs,delayMs,stallMs:+fields.maxFrameGapMs,worstMs,presentation,
    clock:{samples:tail.length,spanMs:tail.at(-1).ms-tail[0].ms,medianMs,earlyWorstMs},
    displayEvidence:displayEvidence(tail,{surface:'offscreen',rate:+fields.sourceFrameRate}),
    last:{audio:last.audio,video:last.video,frames:last.frames}}));
  assert.ok(worstMs < 100);
  assert.ok(Math.abs(last.audio-duration*1000) < 5);
  assert.ok(Math.abs(last.video-duration*1000) < 100);
}
try {
  await checkRecovery(0);
  if (gapMs === 1500) {
    await checkRecovery(125);
    await checkRecovery(-125);
  }
} finally {
  server.closeAllConnections();
  server.close();
}
