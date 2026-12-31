// Short real-file control. The Xbox suite exercises the actual Emby host.
// Use only the local sample selected by the maintainer, never a directory.
import {playbackDrops} from '../../drop-counts.mjs';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {createReadStream,readFileSync,statSync} from 'node:fs';
import {createServer} from 'node:http';
import {randomUUID} from 'node:crypto';
import {join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {attempt,evaluate,profilesFor} from '../seek-network.mjs';

const [harness,localConfig]=process.argv.slice(2);
assert(harness && localConfig,'Pass the recovery harness directory and local configuration JSON');
const {network}=await import(pathToFileURL(join(resolve(harness),'emby-network.mjs')));
const {file,reference,candidate,target,depth,cut,slow,rate,latencyMs}=JSON.parse(
  readFileSync(localConfig,'utf8').replace(/^\uFEFF/,''));
const info=statSync(file);
assert(info.isFile() && resolve(reference)!==resolve(candidate));
assert([target,depth,cut,slow,rate,latencyMs].every(Number.isSafeInteger) && target>0 && depth>0 &&
  cut>0 && cut+1048576<info.size && slow>0 && rate>8 && latencyMs>=0);
const path='/'+randomUUID();
const server=createServer((req,res)=>{
  const range=/^bytes=(\d+)-$/.exec(req.headers.range??'');
  if(req.method!=='GET' || req.url!==path || !range || +range[1]>=info.size)
    return res.writeHead(400).end();
  const start=+range[1], size=info.size;
  const current=statSync(file,{throwIfNoEntry:false});
  if(current?.mtimeMs!==info.mtimeMs || current.size!==size) return res.writeHead(412).end();
  res.writeHead(206,{'Content-Range':'bytes '+start+'-'+(size-1)+'/'+size,
    'Content-Length':size-start,ETag:'"local-control"'});
  const stream=createReadStream(file,{start});
  stream.on('error',()=>res.destroy());
  res.on('close',()=>stream.destroy());
  stream.pipe(res);
});
server.listen(0,'127.0.0.1');
await once(server,'listening');
try {
  const source={url:'http://127.0.0.1:'+server.address().port+path,size:info.size,headers:{}};
  const variants={reference,candidate};
  for(const [i,name] of ['ffmpeg','ffmpeg','jitter','dip','blackout','slow'].entries()){
    const reader=name==='ffmpeg'?'ffmpeg':'windows';
    const profile={name,reader,mbps:name==='slow'?slow:rate,latencyMs,events:profilesFor(cut,rate)[name]??[]};
    let first;
    const order=Object.keys(variants);
    if(i%2) order.reverse();
    for(const variant of order){
      const {playback:p,trace,requestStartMs}=await network(source,profile,url=>attempt(variants[variant],url,target));
      for(const key in p.stages) p.stages[key]=Math.round(p.stages[key]-requestStartMs);
      const issues=evaluate({playback:p,trace,reader,profile,variant},target,depth);
      first??=p.seekActualPositionTicks;
      if(p.seekActualPositionTicks!==first) issues.push('changed-landing');
      console.log(JSON.stringify({name,variant,recovery:p.seekRecoveryDurationMs,gap:p.maxFrameGapMs,
        drops:playbackDrops(p),first:p.seekActualPositionTicks,issues}));
      if(issues.length) process.exitCode=1;
    }
  }
} finally { server.closeAllConnections(); server.close(); }
