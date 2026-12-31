import assert from 'node:assert/strict';
import { createReadStream, statSync, mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { execFile, execFileSync } from 'node:child_process';
import { fileDigest, matrix, labOptions } from './emby-lab.mjs';
import { digest } from './identity.mjs';

// A portable analogue of the private MKV incident. Locate a real video packet
// in this encoding instead of assuming that byte positions survive a remux.
export function generate(file) {
  execFileSync('ffmpeg',['-nostdin','-v','error','-y','-f','lavfi','-i','testsrc2=s=640x360:r=24',
    '-f','lavfi','-i','sine=frequency=440:sample_rate=48000','-t','16','-c:v','libx264',
    '-preset','ultrafast','-threads:v','1','-g','48','-b:v','40M','-maxrate','40M','-minrate','40M',
    '-bufsize','4M','-x264-params','nal-hrd=cbr','-c:a','aac','-fflags','+bitexact',file]);
  const {packets}=JSON.parse(execFileSync('ffprobe',['-v','error','-select_streams','v:0',
    '-show_entries','packet=pos,size,pts_time','-of','json',file]));
  const packet=packets.find(p=>+p.pts_time>=3.5);
  if(!packet || !(+packet.pos>0 && +packet.size>100000)) throw Error('No suitable MKV video packet');
  return [{name:'paced',mbps:60},
    {name:'packet-middle',mbps:60,events:[{atByte:+packet.pos+Math.floor(packet.size/2),disconnect:true}]},
    {name:'packet-start',mbps:60,events:[{atByte:+packet.pos,disconnect:true}]}];
}

// Exhaust the one permitted in-place recovery halfway through a large
// video packet. Matroska must not convert the timeout into an implicit seek
// to the packet header, continue past missing data and report failure at EOF.
async function terminalTimeout(helper,file,size,cut,recovery) {
  const offsets=[];
  const server=createServer((req,res)=>{
    const start=Number(/^bytes=(\d+)-$/.exec(req.headers.range)?.[1]);
    offsets.push(start);
    if(req.url!=='/windows-media.mp4'||(start!==0&&start!==cut)||
        (start===cut&&req.headers['if-range']!=='"same"')) return res.writeHead(416).end();
    if(start===cut && recovery==='missing') return res.writeHead(404).end();
    const changed=start===cut && recovery==='changed';
    res.writeHead(206,{'Content-Length':size-start,'Content-Range':'bytes '+start+'-'+(size-1)+'/'+size,
      ETag:changed?'"changed"':'"same"','Content-Type':'video/x-matroska'});
    // Send a complete body on a validator mismatch. Only validation
    // should prevent reading it, not a second simulated outage.
    if(changed) {
      const replacement=createReadStream(file,{start});
      replacement.on('error',()=>res.destroy());
      res.on('close',()=>replacement.destroy());
      return replacement.pipe(res);
    }
    if(start===cut) return res.flushHeaders();
    const body=createReadStream(file,{end:cut-1});
    body.on('error',()=>res.destroy());
    res.on('close',()=>body.destroy());
    body.pipe(res,{end:false});
  });
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  try {
    const url='http://127.0.0.1:'+server.address().port+'/windows-media.mp4';
    const result=await new Promise(resolve=>execFile(helper,[
      '--stream-url',url,'--scenario','end-of-stream','--duration-seconds','36'],
      {windowsHide:true,timeout:42000,env:{...process.env,NOIRAPLAYER_NATIVE_INSTRUMENTED_AVIO:'1'}},
      (error,stdout,stderr)=>resolve({code:error?.code??0,stdout,stderr})));
    const fields=Object.fromEntries(result.stdout.trim().split(/\s+/).map(x=>x.split('=')));
    console.log('mkv-timeout',JSON.stringify({recovery,cut,offsets,frames:+fields.renderedVideoFrames,code:result.code}));
    assert.deepEqual(offsets,[0,cut]);
    assert.equal(result.code,2);
    assert.match(result.stderr,recovery==='timeout'?/Network media read timed out/:/av_read_frame failed/);
    assert.equal(fields.playbackFailed,'1');
    assert.equal(fields.endOfStreamObserved,'0');
    assert.ok(+fields.renderedVideoFrames>0);
  } finally {
    server.closeAllConnections();
    server.close();
  }
}

async function challenge(root,revision) {
  const run=randomUUID(), folder=join(root,'mkv-'+run);
  mkdirSync(folder);
  const file=join(folder,'repro.mkv'), profiles=generate(file);
  const size=statSync(file).size, sample=await fileDigest(file);
  const server=createServer((req,res)=>{
    const start=Number(/^bytes=(\d+)-$/.exec(req.headers.range)?.[1]);
    if(!Number.isSafeInteger(start) || start>=size) return res.writeHead(416).end();
    res.writeHead(206,{'Content-Length':size-start,'Content-Range':'bytes '+start+'-'+(size-1)+'/'+size,
      ETag:'"'+sample+'"'});
    const stream=createReadStream(file,{start});
    stream.on('error',()=>res.destroy());
    res.on('close',()=>stream.destroy());
    stream.pipe(res);
  });
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  try {
    const helper=join(root,'native-helper','NativePlaybackGraphHeadlessSmokeTests.exe');
    const result=await matrix({durationSeconds:8,profiles,sample},helper,folder,
      {file,size,version:'synthetic-range-v1',url:'http://127.0.0.1:'+server.address().port},
      {run,source:digest(revision)},labOptions([]));
    // This server cuts exactly once and supplies the rest immediately. A
    // restart at an earlier packet can yield a moving image but lose a GOP.
    const issues=[];
    for(const attempt of result.attempts.filter(a=>a.events?.length)) {
      const {trace}=JSON.parse(readFileSync(join(folder,attempt.attempt+'.json'),'utf8'));
      const cut=trace.events[0];
      if(trace.requests.length!==2 || trace.requests[1].offset!==cut.atByte ||
         attempt.retries!==1 || attempt.recoveries!==1) issues.push(attempt.name+':range-recovery');
      if(attempt.frames<188 || attempt.videoMs<7800 || attempt.audioMs<7800) issues.push(attempt.name+':continuity');
    }
    const status=issues.length?'fail':result.status;
    console.log('measure '+JSON.stringify({gap:Math.max(...result.attempts.map(a=>a.maxGapMs)),
      drops:result.attempts.every(a=>a.drops!=null)?Math.max(...result.attempts.map(a=>a.drops)):null,sample}));
    console.log(JSON.stringify({run,status,issues,attempts:result.attempts.map(a=>({
      name:a.name,reason:a.reason,frames:a.frames,videoMs:a.videoMs,tailFreezeMs:a.tailFreezeMs,
      retries:a.retries,recoveries:a.recoveries}))}));
    process.exitCode=status==='pass'?0:status==='fail'?1:2;
    // Keep the intentional outage outside the ordinary performance samples.
    for(const recovery of ['timeout','missing','changed'])
      await terminalTimeout(helper,file,size,profiles.find(p=>p.name==='packet-middle').events[0].atByte,recovery);
  } finally {
    server.close();
    server.closeAllConnections();
  }
}

if(import.meta.main) {
  if(process.argv[2]==='--generate') console.log(JSON.stringify(generate(process.argv[3])));
  else await challenge(process.argv[2],process.argv[3]??'standalone');
}
