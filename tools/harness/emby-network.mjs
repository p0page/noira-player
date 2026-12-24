import { createServer } from 'node:http';
import { once } from 'node:events';
import { randomUUID } from 'node:crypto';
import { setTimeout as wait } from 'node:timers/promises';

export function scenarios({durationSeconds,profiles}) {
  const valid=(n,min,max)=>Number.isInteger(n) && n>=min && n<=max;
  const only=(obj,keys)=>Object.keys(obj).every(k=>keys.includes(k));
  if(!valid(durationSeconds,8,3600) || !Array.isArray(profiles) || !valid(profiles.length,1,24))
    throw Error('invalid-matrix');
  const names=new Set(['file','clean']);
  for(const p of profiles) {
    if(!only(p,['name','mbps','latencyMs','events','expect']) ||
       (p.expect!==undefined && !['continuous','recover'].includes(p.expect)) ||
       !/^[a-z][a-z0-9-]{0,31}$/.test(p.name) ||
       typeof p.name!=='string' || names.has(p.name) || !valid(p.mbps,1,2000) ||
       !valid(p.latencyMs??0,0,10000) || !Array.isArray(p.events??[]) || (p.events?.length??0)>64)
      throw Error('invalid-profile');
    names.add(p.name);
    let next=0;
    for(const e of p.events??[]) {
      // Byte cuts are single-event profiles, independent of timer scheduling.
      if(p.events.length===1 && Object.keys(e).length===2 && e.disconnect===true &&
          valid(e.atByte,1,Number.MAX_SAFE_INTEGER)) continue;
      if(!only(e,['atMs','pauseMs','mbps','disconnect']) || Object.keys(e).length!==2 ||
         !valid(e.atMs,next,durationSeconds*1000-1) ||
         !(valid(e.pauseMs,1,60000) || valid(e.mbps,1,2000) || e.disconnect===true))
        throw Error('invalid-event');
      next=e.atMs+(e.pauseMs??0)+1;
    }
  }
  return [{name:'file'},{name:'clean'},...profiles];
}

// The helper receives only a one-run loopback URL. Only the upstream request
// sees the session. A seek or retry cannot reset the clock or replay an event.
export async function network(upstream, profile, play) {
  const route='/'+randomUUID()+(profile.reader==='ffmpeg'?'/stream.mkv':'/windows-media.mp4');
  const trace={requests:[],events:[],bytes:0,bins250ms:[],errors:[]};
  let origin, rate=profile.mbps, due=0, pauseUntil=0, tag;
  const now=()=>Math.round(performance.now()-origin);
  const server=createServer(async (req,res)=>{
    const match=/^bytes=(\d+)-$/.exec(req.headers.range);
    if(req.method!=='GET' || req.url!==route || !match || +match[1]>=upstream.size)
      return res.writeHead(400).end();
    origin??=performance.now();
    const offset=+match[1], row={atMs:now(),offset,bytes:0,ifRange:!!req.headers['if-range']};
    trace.requests.push(row);
    const controller=new AbortController(), {signal}=controller;
    // Timed faults are link changes, independent of whether the client
    // currently drains the socket. Record actual delivery separately.
    let timer,cut=false;
    const fire=e=>{
      clearTimeout(timer);
      const event={...e,actualMs:now(),offset:offset+row.bytes,request:trace.requests.indexOf(row)};
      trace.events.push(event);
      if(e.disconnect) {
        cut=true;
        res.socket.end();
        controller.abort();
        return;
      }
      if(e.pauseMs) pauseUntil=due=event.actualMs+e.pauseMs;
      else { rate=e.mbps; due=event.actualMs; }
      arm();
    };
    const arm=()=>{
      const e=profile.events?.[trace.events.length];
      if(e?.atMs===undefined) return;
      timer=setTimeout(()=>{
        if(signal.aborted || !res.socket || profile.events[trace.events.length]!==e) return;
        if(now()<e.atMs) return arm();
        fire(e);
      },Math.max(0,e.atMs-now()));
    };
    res.on('close',()=>controller.abort());
    res.on('error',()=>controller.abort());
    try {
      if(profile.latencyMs) await wait(profile.latencyMs,null,{signal});
      const headers={...upstream.headers,Range:req.headers.range};
      if(row.ifRange) {
        if(!tag || req.headers['if-range']!==tag) throw Error('validator');
        headers['If-Range']=tag;
      }
      const r=await fetch(upstream.url,{headers,redirect:'error',signal});
      row.status=r.status;
      row.headersMs=now();
      const range='bytes '+offset+'-'+(upstream.size-1)+'/'+upstream.size;
      const etag=r.headers.get('etag');
      row.strongTag=!!etag && /^"[^"]+"$/.test(etag);
      if(r.status!==206 || r.headers.get('content-range')!==range ||
          +r.headers.get('content-length')!==upstream.size-offset ||
          (tag!==undefined && tag!==etag)) throw Error('range');
      tag=etag;
      res.writeHead(206,{'Content-Range':range,'Content-Length':upstream.size-offset,
        'Content-Type':'video/x-matroska','Accept-Ranges':'bytes',...(etag?{ETag:etag}:{})});
      res.flushHeaders();
      arm();
      for await(const chunk of r.body) {
        // Cap each write to about 5 ms of link capacity. Bound timer catch-up
        // after idle/backpressure and never give credit for a blackout.
        for(let i=0;i<chunk.length;) {
          signal.throwIfAborted();
          for(let left=pauseUntil-now();left>0;left=pauseUntil-now()) await wait(left,null,{signal});
          const e=profile.events?.[trace.events.length];
          if(e && (now()>=e.atMs || offset+row.bytes===e.atByte)) {
            fire(e);
            if(cut) return;
            continue;
          }
          const untilCut=e?.atByte>offset+row.bytes ? e.atByte-offset-row.bytes : Infinity;
          const part=chunk.subarray(i,i+Math.min(untilCut,rate?Math.ceil(rate*625):65536));
          if(rate) {
            // Windows timers may wake 15.6 ms late. Preserve fractional credit
            // across those wakes, while bounding bursts after backpressure.
            due=Math.max(now()-25,due)+part.length/(rate*125);
            const delay=due-now();
            if(delay>0) await wait(delay,null,{signal});
          }
          // Recompute chunk size and pacing if the timer changed the link
          // while a write was sleeping. Never write into a blackout.
          if(e!==profile.events?.[trace.events.length]) continue;
          const t=now(), bin=Math.floor(t/250);
          row.firstByteMs??=t;
          row.lastByteMs=t;
          trace.bins250ms[bin]=(trace.bins250ms[bin]??0)+part.length;
          const last=trace.events.at(-1);
          if(last) last.nextWriteMs??=t;
          i+=part.length;
          row.bytes+=part.length;
          trace.bytes+=part.length;
          if(!res.write(part)) await once(res,'drain',{signal});
        }
      }
      res.end();
    } catch {
      if(!signal.aborted) trace.errors.push({atMs:now(),offset});
      if(!cut) res.destroy();
    } finally { clearTimeout(timer); controller.abort(); }
  });
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  try {
    const playback=await play('http://127.0.0.1:'+server.address().port+route);
    return {playback,trace,requestStartMs:origin};
  } finally {
    server.close();
    server.closeAllConnections();
  }
}
