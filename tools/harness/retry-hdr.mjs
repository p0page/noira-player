// One loopback server and the same native graph throughout. The first body
// breaks and its replacement fails If-Range validation. The next open is
// rejected before any frame. A fresh retry must then resume in PQ, accept
// an SDR source and restore SDR on explicit stop of the last HDR source.
import assert from 'node:assert/strict';
import { execFile, execFileSync } from 'node:child_process';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { join } from 'node:path';

const root=process.argv[2];
const helper=join(root,'native-helper/NativePlaybackGraphHeadlessSmokeTests.exe');
const sample=join(root,'samples/retry-pq.mkv');
execFileSync('ffmpeg',['-nostdin','-v','error','-y','-f','lavfi','-i','testsrc2=s=640x360:r=24000/1001',
  '-f','lavfi','-i','anullsrc=r=48000:cl=stereo','-t','12','-c:v','libx265','-pix_fmt','yuv420p10le',
  '-preset','ultrafast','-crf','8','-color_trc','smpte2084','-color_primaries','bt2020',
  '-colorspace','bt2020nc','-color_range','tv','-x265-params',
  'pools=2:frame-threads=1:keyint=48:min-keyint=48:scenecut=0:hdr10=1:repeat-headers=1:log-level=error:colorprim=bt2020:transfer=smpte2084:colormatrix=bt2020nc',
  '-c:a','aac',sample],{windowsHide:true});
const pq=readFileSync(sample);
const sdr=readFileSync(join(root,'samples/native-headless-av-smoke.mp4'));
const cut=Math.floor(pq.length*0.53);
const path='/windows-media.mp4';
let opens=0,rejected=0,missing=0,switched=0;
const server=createServer((req,res)=>{
  if(req.url===path+'/missing'+path) {
    missing++;
    res.writeHead(404).end();
    return;
  }
  const isSdr=req.url===path+'/sdr'+path;
  if(!isSdr) assert.equal(req.url,path);
  const media=isSdr?sdr:pq;
  const start=Number(/^bytes=(\d+)-$/.exec(req.headers.range)?.[1]);
  assert.ok(Number.isSafeInteger(start)&&start<media.length);
  if(!start&&!req.headers['if-range']) {
    if(isSdr) switched++;
    else opens++;
  }
  const broken=!isSdr&&opens===1;
  if(broken&&start===cut) {
    assert.equal(req.headers['if-range'],'"same"');
    rejected++;
  }
  res.writeHead(206,{'Content-Range':'bytes '+start+'-'+(media.length-1)+'/'+media.length,
    'Content-Length':media.length-start,ETag:broken&&start===cut?'"changed"':'"same"',
    'Content-Type':isSdr?'video/mp4':'video/x-matroska'});
  if(broken&&!start) res.write(media.subarray(0,cut),()=>setTimeout(()=>res.destroy(),80));
  else res.end(media.subarray(start));
});
server.listen(0,'127.0.0.1');
await once(server,'listening');
try {
  const url='http://127.0.0.1:'+server.address().port+path;
  const result=await new Promise(resolve=>execFile(helper,['--stream-url',url,'--scenario','retry-hdr'],
    {windowsHide:true,timeout:45000,env:{...process.env,NOIRAPLAYER_NATIVE_INSTRUMENTED_AVIO:'1'}},
    (error,stdout,stderr)=>resolve({code:error?.code??0,stdout,stderr})));
  console.log({opens,rejected,missing,switched,code:result.code},result.stdout.trim());
  assert.equal(result.code,0,result.stderr.slice(-600));
  assert.equal(opens,3);
  assert.equal(rejected,1);
  assert.ok(missing>0);
  assert.equal(switched,1);
  assert.match(result.stdout,/hdrRequests=2 retainedPq=1 resumedPq=1/);
} finally {
  server.closeAllConnections();
  server.close();
}
