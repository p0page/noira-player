// Run after an isolated native matrix. Uses only generated, local content.
// node tools/quality-run/long-buffer.mjs artifacts/quality-run/native-headless-smoke-... 80 adaptive simulated
// Rates in Mbit/s. Modes: fixed (32 MiB ceiling), capacity (unpaced), adaptive.
// Without the final "simulated" argument use actual Windows budget readings.
import {playbackDrops} from '../harness/drop-counts.mjs';
import assert from 'node:assert/strict';
import { execFile,execFileSync } from 'node:child_process';
import { createServer } from 'node:http';
import { createReadStream, statSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { randomUUID } from 'node:crypto';
import { performance } from 'node:perf_hooks';

const root=resolve(process.argv[2]);
const rate=Number(process.argv[3]);
assert.ok([40,80,120].includes(rate));
assert.ok(!process.argv[5] || process.argv[5]==='simulated');
const simulated=process.argv[5]==='simulated';
assert.ok(!process.argv[6] || process.argv[6]==='slow');
const slow=process.argv[6]==='slow';
const mode=process.argv[4]??'adaptive';
assert.ok(['adaptive','fixed','capacity'].includes(mode));
const helper=join(root,'native-helper/NativePlaybackGraphHeadlessSmokeTests.exe');
const media=join(root,'samples/long-'+rate+'.mp4');
const started=performance.now();
const mib=1024*1024;
const size=()=>statSync(media,{throwIfNoEntry:false})?.size??0;
if(Math.abs(size()/(rate*125000*120)-1)>.02) {
  execFileSync('ffmpeg',['-v','error','-y','-nostdin','-stream_loop','-1','-i',join(root,'samples/native-headless-av-smoke.mp4'),
    '-map','0:v:0','-map','0:a:0','-c:v','libx264','-preset','ultrafast','-b:v',rate+'M','-minrate',rate+'M',
    '-maxrate',rate+'M','-bufsize',rate*100+'k','-x264-params','nal-hrd=cbr','-c:a','copy','-t','120',
    '-movflags','+faststart',media]);
}
const bytes=size();
assert.ok(Math.abs(bytes/(rate*125000*120)-1)<.02);
let epoch, sent=0;
const elapsed=()=>performance.now()-epoch;
const stalls=slow?[[0,3000],[96000,3000],[110000,3000]]:[[16000,3000],[43000,8000],[78000,15000]];
const requests=[], events=[], traces=[];
const server=createServer(async(req,res)=>{
  if (req.url!=='/windows-media.mp4') {res.writeHead(404);res.end();return;}
  const offset=Number(/^bytes=(\d+)-$/.exec(req.headers.range)?.[1]);
  assert.ok(Number.isInteger(offset) && offset>=0 && offset<bytes);
  if(offset)assert.equal(req.headers['if-range'],'"long"');
  epoch??=performance.now();
  requests.push({ms:Math.round(elapsed()),offset});
  res.writeHead(206,{'Content-Range':'bytes '+offset+'-'+(bytes-1)+'/'+bytes,
    'Content-Length':bytes-offset,ETag:'"long"','Content-Type':'video/mp4'});
  res.flushHeaders();
  const file=createReadStream(media,{start:offset,highWaterMark:128*1024});
  let next=elapsed();
  for await(const chunk of file){
    if(res.destroyed)break;
    const delay=next-elapsed();
    if(delay>0)await sleep(delay);
    const now=elapsed();
    const outage=stalls.find(([at,ms])=>now>=at && now<at+ms);
    if(outage){
      if(!events.some(e=>e.at===outage[0]))events.push({at:outage[0],sent,last:traces.at(-1)});
      await sleep(outage[0]+outage[1]-now);
      next=elapsed();
    }
    if(res.destroyed)break;
    const t=elapsed();
    const factor=slow ? (t>=20000 && t<80000 ? .7 : t>=80000 && t<85000 ? 1.05 : 2) :
      t>=95000 && t<103000 ? .7 : t>=103000 && t<108000 ? 1.05 : 2;
    next=Math.max(next,t-15)+1000*chunk.length/(factor*rate*125000);
    sent+=chunk.length;
    if(!res.write(chunk))await new Promise(resolve=>{
      function ready(){res.off('drain',ready);res.off('close',ready);resolve();}
      res.once('drain',ready);res.once('close',ready);
    });
  }
  res.end();
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
try{
  const url='http://127.0.0.1:'+server.address().port+'/windows-media.mp4';
  const result=await new Promise(resolve=>{
    const child=execFile(helper,['--stream-url',url,'--scenario','end-of-stream','--duration-seconds','185'],
      {timeout:195000, env:{...process.env,NOIRAPLAYER_NATIVE_INSTRUMENTED_AVIO:'1',NOIRA_BUFFER_TRIAL:mode,NOIRA_SIMULATED_BUDGET:simulated?'1':'0'}},
      (error,stdout,stderr)=>resolve({code:error?.code??0,stdout,stderr}));
    let partial='';
    child.stderr.on('data',s=>{
      const lines=(partial+s).split('\n');partial=lines.pop();
      for(const line of lines){
        const m=/^buffer (\d+) (\d+) (\d+) (\d+) (\d+)/.exec(line);
        if(m)traces.push({ms:Math.round(elapsed()),target:+m[1],available:+m[2],peak:+m[3],
          rate:+m[4],delay:+m[5],seconds:+m[4]?+m[2]*8/+m[4]:0});
      }
    });
  });
  const fields=Object.fromEntries(result.stdout.trim().split(/\s+/).map(t=>t.split('=')));
  const {endOfStreamObserved,playbackFailed,renderedVideoFrames,droppedVideoFrames,maxFrameGapMs}=fields;
  const metrics={rate,mode,simulated,slow,firstMs:fields.nativeFirstFrameDurationMs,bytes,events,requests,budget:result.stderr.match(/^budget .*$/m)?.[0],endOfStreamObserved,playbackFailed,renderedVideoFrames,
    droppedVideoFrames,seekPrerollDroppedFrames:fields.seekPrerollDroppedFrames,
    nonPrerollDroppedFrames:playbackDrops(fields),maxFrameGapMs,peakMiB:Math.max(0,...traces.map(t=>t.peak))/mib,
    seconds:(performance.now()-started)/1000,code:result.code};
  console.log(JSON.stringify(metrics));
  writeFileSync(join(root,'long-'+rate+'-'+randomUUID()+'.json'),JSON.stringify({...metrics,traces}));
  assert.equal(result.code,0,result.stderr.slice(-200));
  assert.equal(endOfStreamObserved,'1');
  assert.equal(playbackFailed,'0');
  assert.ok(+renderedVideoFrames>3400 && traces.length>20);
  assert.equal(events.length,3);
  assert.notEqual(metrics.nonPrerollDroppedFrames,null);
  if(slow) assert.ok(+maxFrameGapMs<1000 && metrics.nonPrerollDroppedFrames<100);
  if(simulated && mode!=='fixed')assert.ok(metrics.peakMiB>32);
  assert.ok(metrics.peakMiB<=(mode==='fixed'?32:128));
} finally {server.closeAllConnections();server.close();}
