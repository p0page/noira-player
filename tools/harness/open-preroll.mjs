// Decode order is intentionally different from presentation order. Use
// ffprobe's source timestamps so a skipped landing picture cannot pass
// merely because the player reports a smaller preroll count.
import {nonPrerollDrops} from './drop-counts.mjs';
import assert from 'node:assert/strict';
import {execFileSync,spawnSync} from 'node:child_process';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';

const root = process.argv[2];
const helper = join(root,'native-helper','NativePlaybackGraphHeadlessSmokeTests.exe');
const file = join(root,'samples','open-preroll.mkv');
const options = {encoding:'utf8',windowsHide:true,timeout:60000};
execFileSync('ffmpeg',['-nostdin','-v','error','-y','-f','lavfi','-i','testsrc2=s=640x360:r=24000/1001',
  '-f','lavfi','-i','sine=frequency=440:sample_rate=48000','-t','7','-c:v','libx265','-threads:v','2',
  '-preset','fast','-x265-params','pools=2:frame-threads=1:bframes=3:b-adapt=0:b-pyramid=1:keyint=96:min-keyint=96:scenecut=0:open-gop=0:log-level=error',
  '-c:a','pcm_s16le',file],options);
const {packets} = JSON.parse(execFileSync('ffprobe',['-v','error','-select_streams','v:0','-show_packets',
  '-show_entries','packet=pts_time,flags','-of','json',file],options));
const pts = packets.map(p=>Math.round(Number(p.pts_time)*1e7));
assert.ok(pts.length>155 && pts.every(Number.isSafeInteger));
assert.ok(pts.some((p,i)=>p<pts[i-1]),'fixture must reorder pictures');
assert.equal(packets.filter(p=>p.flags.includes('K')).length,2);
pts.sort((a,b)=>a-b);
const trials = [];
for(const startMs of [0,80,100,750,3900,4750,5940]){
  const target = startMs*10000;
  const first = pts.findIndex(p=>p+500000>=target);
  const r = spawnSync(helper,['--stream-url',pathToFileURL(file).href,'--scenario','open-preroll',
    '--duration-seconds','1','--start-position-ticks',String(target)],{...options,timeout:12000});
  const id = 'HEVC open at '+startMs+' ms';
  assert.equal(r.status,0,id);
  const frames = r.stderr.split(/\r?\n/).filter(s=>s.startsWith('openingFrame ')).map(line=>{
    const values = line.split(' ').slice(1).map(Number);
    assert.equal(values.length,7,id);
    assert.ok(values.every(Number.isSafeInteger),id);
    const [n,video,audio,drops,preroll,hardware,software] = values;
    assert.equal(nonPrerollDrops(drops,preroll),0,id+' normal drops');
    assert.equal(video,pts[first+n-1],id+' picture '+n);
    return {n,video,audio,preroll,hardware,software};
  });
  assert.ok(frames.length>=8,id+' insufficient samples');
  const head = frames[0], tail = frames.at(-1);
  // The render thread can already have submitted frame two before our
  // first poll. Read the first PTS captured when Present succeeded.
  const firstTicks = Number(/^openingFirst=(\d+)\r?$/m.exec(r.stdout)?.[1]);
  assert.equal(firstTicks,pts[first],id+' first picture');
  if(startMs===3900 && tail.hardware>0 && !tail.software){
    // This point is inside the very first closed GOP. Decoding every
    // picture would land on the same PTS, but miss the optimization.
    assert.ok(head.preroll>0 && head.preroll<first,id+' hardware preroll was not reduced');
  }
  assert.ok(tail.n>=10 && tail.audio>head.audio && tail.audio>target,id+' progress');
  assert.ok(Math.abs(tail.audio-tail.video)<750000,id+' audio residual');
  assert.ok(tail.hardware+tail.software>0,id+' decode evidence');
  trials.push({startMs,firstTicks,preroll:head.preroll,frames:tail.n,
    hardware:tail.hardware,software:tail.software,residualMs:(tail.audio-tail.video)/10000});
}
console.log('measure '+JSON.stringify({trials}));
