// Probe the validator at the join, not just the preceding tail request.
// This serves a single pinned file on loopback. It does not use an Emby session.
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {createReadStream,readFileSync,statSync} from 'node:fs';
import {randomUUID,createHash} from 'node:crypto';
import {once} from 'node:events';
import {attempt} from './seek-network.mjs';

const [configFile,mediaFile,clusterByte,only]=process.argv.slice(2);
const {candidate,target,cut}=JSON.parse(readFileSync(configFile));
const cluster=Number(clusterByte),size=statSync(mediaFile).size;
assert(Number.isSafeInteger(cluster) && cluster>0 && cluster<size-65536);
const hash=createHash('sha256');
for await(const chunk of createReadStream(mediaFile)) hash.update(chunk);
console.log('Sample',hash.digest('hex'));
let first;
const checks=['stable','untagged','changed','wrong-offset','wrong-size','disabled','retry-changed','retry-stable'];
assert(!only||checks.includes(only));
for(const scenario of only?[only]:checks){
  const path='/'+randomUUID()+'/windows-media.mp4';
  const ranges=[];
  let probed=false;
  const interrupt=scenario.startsWith('retry-')||scenario==='disabled';
  const server=createServer((req,res)=>{
    const start=Number(/^bytes=(\d+)-$/.exec(req.headers.range)?.[1]);
    if(req.method!=='GET'||req.url!==path||!Number.isSafeInteger(start)||start>=size)
      return res.writeHead(400).end();
    const tagged=scenario!=='untagged';
    const tail=start>=size-65536,join=probed&&!tail;
    ranges.push({start,tag:req.headers['if-range'],tail,join});
    probed||=tail;
    const retry=interrupt && join && start===cut;
    const from=start+Number(join&&scenario==='wrong-offset');
    const total=size+Number(join&&scenario==='wrong-size');
    res.writeHead(206,{'Accept-Ranges':'bytes','Content-Type':'video/x-matroska',
      'Content-Length':size-start,'Content-Range':`bytes ${from}-${size-1}/${total}`,
      ...(tagged?{ETag:(join&&scenario==='changed')||(retry&&scenario==='retry-changed')?'"changed"':'"stable"'}:{})});
    const truncate=interrupt&&join&&!retry&&start<cut;
    const body=createReadStream(mediaFile,truncate?{start,end:cut-1}:{start});
    res.on('close',()=>body.destroy());
    body.on('error',()=>res.destroy());
    // A short response on a still-live keep-alive socket would exercise
    // the separate read timeout, not an immediate failed producer.
    body.pipe(res,{end:!truncate});
    if(truncate) body.once('end',()=>res.socket?.end());
  });
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  try {
    const p=await attempt(candidate,'http://127.0.0.1:'+server.address().port+path,target,{disableRecovery:scenario==='disabled'});
    console.log(scenario,p.exit,p.status,p.seekActualPositionTicks,p.playbackFailed,p.readRecoveryCount,ranges.map(r=>r.start).join(','));
    assert.equal(p.provider,'windows-loopback-avio');
    assert.equal(p.signal,null);
    assert(p.preSeekRenderedVideoFrames>0 && p.seekTargetPositionTicks===target);
    assert.equal(ranges[0].start,0);
    assert(ranges.some(r=>r.tail));
    for(const r of ranges) assert.equal(r.tag,r.start&&scenario!=='untagged'?'"stable"':undefined);
    const joins=ranges.filter(r=>r.join);
    if(scenario==='untagged') assert.equal(joins.at(-1).start,cluster);
    else {
      assert.equal(joins.length,scenario.startsWith('retry-')?2:1);
      if(interrupt) assert(joins[0].start<cut);
      if(scenario.startsWith('retry-')) assert.equal(joins[1].start,cut);
      assert(joins[0].start>cluster+1048576,'Did not attempt to reuse a prefix');
    }
    if(scenario==='disabled'||scenario==='retry-changed'){
      assert.equal(p.exit,2);
      assert.equal(p.readRecoveryCount,0);
      assert(p.playbackFailed===1 || p.status==='failed');
      if(scenario==='disabled') assert.equal(p.readRetryCount,0);
    } else if(['stable','untagged','retry-stable'].includes(scenario)){
      if(scenario==='retry-stable') assert.equal(p.readRecoveryCount,1);
      assert.equal(p.exit,0);
      assert.equal(p.status,'completed');
      assert(Math.abs(p.seekActualPositionTicks-target)<=1e6 && p.renderedVideoFrames>0 &&
        p.videoPositionTicks>target+1e7 && p.audioClockTicks>target+1e7);
      first??=p.seekActualPositionTicks;
      assert.equal(p.seekActualPositionTicks,first);
    } else {
      assert.equal(p.exit,2);
      assert(Number.isFinite(p.stages['seek-failed']) && !('completed' in p.stages));
      assert.equal(p.status,'failed');
      assert.equal(p.seekActualPositionTicks,-1);
      assert.equal(p.seekRecoveryDurationMs,0);
      assert.equal(p.renderedVideoFrames,0);
    }
  } finally {
    server.close();
    server.closeAllConnections();
  }
}