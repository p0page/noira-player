import { createReadStream, statSync, mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { execFileSync } from 'node:child_process';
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
      drops:Math.max(...result.attempts.map(a=>a.drops)),sample}));
    console.log(JSON.stringify({run,status,issues,attempts:result.attempts.map(a=>({
      name:a.name,reason:a.reason,frames:a.frames,videoMs:a.videoMs,tailFreezeMs:a.tailFreezeMs,
      retries:a.retries,recoveries:a.recoveries}))}));
    process.exitCode=status==='pass'?0:status==='fail'?1:2;
  } finally {
    server.close();
    server.closeAllConnections();
  }
}

if(import.meta.main) {
  if(process.argv[2]==='--generate') console.log(JSON.stringify(generate(process.argv[3])));
  else await challenge(process.argv[2],process.argv[3]??'standalone');
}
