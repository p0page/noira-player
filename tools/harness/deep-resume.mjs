// Run against the same Windows AVIO reader as HTTPS. Select the target
// cluster or the end-of-file cues by offset, never by request ordinal.
import assert from 'node:assert/strict';
import {execFile,execFileSync} from 'node:child_process';
import {once} from 'node:events';
import {createReadStream,statSync} from 'node:fs';
import {createServer} from 'node:http';
import {join,resolve} from 'node:path';

const root=resolve(process.argv[2]);
const helper=join(root,'native-helper','NativePlaybackGraphHeadlessSmokeTests.exe');
const file=join(root,'deep-resume.mkv');
execFileSync('ffmpeg',['-nostdin','-v','error','-y','-f','lavfi','-i','testsrc2=s=320x180:r=24',
  '-f','lavfi','-i','sine=frequency=440:sample_rate=48000','-t','1200','-c:v','libx264',
  '-preset','ultrafast','-threads:v','2','-g','48','-b:v','512k','-maxrate','512k',
  '-bufsize','512k','-x264-params','nal-hrd=cbr','-c:a','eac3','-b:a','192k',file]);
const size=statSync(file).size;
const measured={};
for (const scenario of ['start','resume','once','index','body','seek','permanent','changed','unvalidated','trickle']) {
  const target=scenario==='start'?0:1139;
  const ranges=[];
  const server=createServer((req,res)=>{
    const start=Number(/^bytes=(\d+)-$/.exec(req.headers.range)?.[1]);
    assert.ok(Number.isSafeInteger(start) && start<size);
    const validated=scenario!=='unvalidated';
    if(start) assert.equal(req.headers['if-range'],validated?'"original"':undefined);
    const cluster=start>size*0.90 && start<size*0.98;
    const inject=scenario==='index'?start>size*0.99:cluster;
    if(inject) {
      ranges.push(start);
      if(['permanent','unvalidated'].includes(scenario) ||
          (['once','index','seek'].includes(scenario) && ranges.length===1)) return;
    }
    res.writeHead(206,{'Content-Length':size-start,'Content-Range':'bytes '+start+'-'+(size-1)+'/'+size,
      ...(validated?{ETag:cluster && scenario==='changed'?'"other"':'"original"'}:{})});
    if(inject && scenario==='body' && ranges.length===1) return res.flushHeaders();
    const trickle=inject && scenario==='trickle';
    const body=createReadStream(file,{start,highWaterMark:trickle?1024:65536});
    res.on('close',()=>body.destroy());
    body.on('error',()=>res.destroy());
    if(trickle) {
      body.on('data',chunk=>{
        body.pause();
        res.write(chunk);
        setTimeout(()=>body.resume(),450).unref();
      });
      body.on('end',()=>res.end());
    } else body.pipe(res);
  });
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  try {
    const before=performance.now();
    const {err,stdout,stderr}=await new Promise(resolve=>execFile(helper,[
      '--stream-url','http://127.0.0.1:'+server.address().port+'/windows-media.mp4',
      '--duration-seconds','2',...(scenario==='seek'
        ? ['--scenario','timeline','--seek-target-position-ticks',String(target*1e7)]
        : ['--start-position-ticks',String(target*1e7)])],
      {windowsHide:true,timeout:17000,env:{...process.env,NOIRAPLAYER_NATIVE_INSTRUMENTED_AVIO:'1'}},
      (err,stdout,stderr)=>resolve({err,stdout,stderr})));
    const elapsed=Math.round(performance.now()-before);
    const m=Object.fromEntries(stdout.trim().split(/\s+/).map(t=>t.split('=')));
    const bytes=+m.nativeStartupSeekBytesRead + +m.nativeFirstFrameTransportBytesRead;
    const openMs=Math.round(+m.nativeGraphOpenDurationMs);
    const end=+m.videoPositionTicks/1e7;
    console.log(JSON.stringify({scenario,elapsed,openMs,ranges,bytes,end,exit:err?.code??err?.signal??0}));
    const retry=['once','index','body','seek','permanent'].includes(scenario);
    assert.equal(ranges.length,!target?0:retry?2:1,stderr.slice(-600));
    if(retry) assert.equal(ranges[0],ranges[1]);
    if(['permanent','changed','unvalidated','trickle'].includes(scenario)) {
      assert.equal(err?.code,2);
      if(scenario==='changed') assert.match(stderr,/media range seek failed/);
      else if(scenario==='trickle') assert.match(stderr,/Network media read timed out/);
      else assert.match(stderr,/Network media seek timed out/);
      assert.doesNotMatch(stderr,/graph-open-completed/);
      assert.ok(elapsed<(scenario==='trickle'?15000:10000));
    } else {
      assert.ifError(err);
      assert.equal(m.nativeStartupSeekTransportProvider,'windows-loopback-avio');
      // At t=0 the first frame may be entirely in FFmpeg's probe buffer.
      // A genuine deep start must still read the new cluster over AVIO.
      assert.ok(bytes>=0 && bytes<4*1024*1024);
      if(target && scenario!=='seek') assert.ok(bytes>0);
      else {
        assert.equal(m.ffmpegOpenInputTransportProvider,'windows-loopback-avio');
        assert.ok(+m.ffmpegOpenInputBytesRead>0 && +m.nativeFirstFrameDemuxBytes>0);
      }
      if(scenario==='seek') {
        assert.equal(m.seekStatus,'completed');
        assert.ok(Math.abs(+m.seekActualPositionTicks/1e7-target)<0.1);
        assert.ok(Number.isFinite(+m.seekRecoveryDurationMs) && +m.seekRecoveryDurationMs>0);
        measured.seekRecovery=+m.seekRecoveryDurationMs;
      }
      assert.ok(+m.renderedVideoFrames>=(scenario==='seek'?15:35) && +m.submittedAudioFrames>0);
      assert.ok(end>target+0.5 && end<target+4 && Math.abs(+m.audioClockTicks/1e7-end)<0.5);
      assert.ok(Number.isFinite(openMs) && openMs>0);
      const prefix=retry?'retry':'normal';
      for(const [key,value] of [['Open',openMs],['Elapsed',elapsed]])
        measured[prefix+key]=Math.max(measured[prefix+key]??0,value);
    }
  } finally {
    server.close();
    server.closeAllConnections();
  }
}
console.log('measure '+JSON.stringify(measured));
