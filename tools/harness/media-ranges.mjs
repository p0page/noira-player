import { createServer } from 'node:http';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import assert from 'node:assert/strict';

const media=Buffer.from(Array.from({length:262144},(_,i)=>i%251));
const large=Buffer.alloc(65*1024*1024+133);
for(let i=0;i<large.length;i++) large[i]=i%251;
const received=[];
const validators=[];
const server=createServer((req,res)=>{
  const offset=Number(/^bytes=(\d+)-$/.exec(req.headers.range??'')?.[1]);
  received.push(offset);
  if(req.url==='/xsx-capacity'){
    // Repeat an exact multiple of the 251-byte pattern without allocating
    // another 256 MiB in the server. Leave data past the reader's cap.
    const chunk=large.subarray(0,251*65536);
    res.writeHead(206,{'Content-Range':'bytes 0-'+(17*chunk.length-1)+'/'+(17*chunk.length),
      'Content-Length':17*chunk.length,ETag:'"stable"'});
    for(let i=0;i<17;i++) res.write(chunk);
    return res.end();
  }
  if(req.url.startsWith('/continuation')){
    validators.push(req.headers['if-range']);
    const start=offset && req.url==='/continuation-offset'?offset-1:offset;
    const tag=offset && req.url==='/continuation-changed'?'"changed"':'"stable"';
    res.writeHead(206,{'Content-Range':'bytes '+start+'-'+(large.length-1)+'/'+large.length,
      'Content-Length':large.length-start,ETag:tag});
    if(!offset) {res.write(large.subarray(0,4*1024*1024));return res.socket.end();}
    return res.end(large.subarray(start));
  }
  if(req.url.startsWith('/history')){
    validators.push(req.headers['if-range']);
    const replay=offset===100+2*1024*1024;
    const start=replay&&req.url==='/history-offset'?offset-1:offset;
    const tag=replay&&req.url==='/history-changed'?'"different"':'"stable"';
    res.writeHead(206,{'Content-Range':'bytes '+start+'-'+(large.length-1)+'/'+large.length,
      'Content-Length':large.length-start,ETag:tag});
    return res.end(large.subarray(start));
  }
  if(req.url==='/ahead' || req.url==='/seek-index' || req.url==='/seek-index-stall'){
    validators.push(req.headers['if-range']);
    res.writeHead(206,{'Content-Range':'bytes '+offset+'-'+(large.length-1)+'/'+large.length,
      'Content-Length':large.length-offset,ETag:'"stable"'});
    if(!offset && req.url==='/seek-index-stall'){
      res.write(large.subarray(0,65536));
      return;
    }
    return res.end(large.subarray(offset));
  }
  if(req.url.startsWith('/stall')){
    validators.push(req.headers['if-range']);
    const tag=req.url==='/stall-changed' && offset ? '"different"' : '"stable"';
    res.writeHead(206,{'Content-Range':'bytes '+offset+'-262143/262144','Content-Length':media.length-offset,ETag:tag});
    if(!offset){
      res.write(media.subarray(0,65536));
      if(req.url==='/stall-slow') setTimeout(()=>res.end(media.subarray(65536)),900);
    }else if(req.url!=='/stall-permanent') res.end(media.subarray(offset));
    else res.flushHeaders();
    return;
  }
  if(req.url!=='/media'){
    validators.push(req.headers['if-range']);
    const short=req.url==='/cut' && offset===0;
    const end=short?media.length:Math.min(media.length,offset+65536);
    const tag=req.url==='/changed' && offset>0?'"different"':req.url==='/weak'?'W/"weak"':'"stable"';
    res.writeHead(206,{'Content-Range':'bytes '+offset+'-'+(end-1)+'/'+media.length,
      'Content-Length':end-offset-(req.url==='/bad-length'?1:0),ETag:tag});
    if(short){
      res.write(media.subarray(0,65536));
      setTimeout(()=>res.destroy(),120);
      return;
    }
    return res.end(media.subarray(offset,end));
  }
  if(offset===37){res.writeHead(200);return res.end(media);}
  if(offset===39){res.writeHead(302,{Location:'/redirect'});return res.end();}
  const start=offset===38?0:offset;
  res.writeHead(206,{'Content-Range':'bytes '+start+'-262143/262144','Content-Length':media.length-start});
  res.end(media.subarray(start));
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
try {
  const {stdout}=await promisify(execFile)(process.argv[2],['ranges','http://127.0.0.1:'+server.address().port+'/media'],{timeout:20000});
  assert.match(stdout,/Ranges passed/);
  assert.deepEqual(received,[0,190001,13,37,38,39]);
  for(const scenario of ['segments','changed','weak','bad-length','cut']){
    received.length=validators.length=0;
    const url='http://127.0.0.1:'+server.address().port+'/'+scenario;
    const result=await promisify(execFile)(process.argv[2],[scenario,url],{timeout:20000});
    const offsets=scenario==='changed'?[0,65536]:['weak','bad-length'].includes(scenario)?[0]:
      [0,65536,131072,196608,65532];
    assert.equal(result.stdout.trim(),scenario+' passed');
    assert.deepEqual(received,offsets);
    assert.deepEqual(validators,offsets.map(offset=>offset?'"stable"':undefined));
  }
  received.length=validators.length=0;
  for(const scenario of ['continuation','continuation-changed','continuation-offset','continuation-seek']){
    const url='http://127.0.0.1:'+server.address().port+'/'+scenario;
    await promisify(execFile)(process.argv[2],[scenario,url],{timeout:15000});
    assert.equal(received.length,scenario==='continuation-seek'?3:2);
    assert.equal(received[0],0);
    assert.ok(received[1]>=1024*1024 && received[1]<=4*1024*1024);
    if(scenario==='continuation-seek') assert.equal(received[2],8*1024*1024);
    assert.deepEqual(validators,[undefined,...received.slice(1).map(()=>'"stable"')]);
    received.length=validators.length=0;
  }
  for(const scenario of ['history','history-changed','history-offset','history-pressure']){
    const url='http://127.0.0.1:'+server.address().port+'/'+scenario;
    await promisify(execFile)(process.argv[2],[scenario,url],{timeout:15000});
    assert.deepEqual(received,[0,100,24*1024*1024,scenario==='history-pressure'?100:100+2*1024*1024]);
    assert.deepEqual(validators,[undefined,'"stable"','"stable"','"stable"']);
    received.length=validators.length=0;
  }
  const ahead=await promisify(execFile)(process.argv[2],['ahead','http://127.0.0.1:'+server.address().port+'/ahead'],{timeout:15000});
  assert.deepEqual(received,[0,70137,large.length-7]);
  assert.deepEqual(validators,[undefined,'"stable"','"stable"']);
  assert.match(ahead.stdout,/ahead passed/);
  console.log(ahead.stdout.trim());
  received.length=validators.length=0;
  const capacity=await promisify(execFile)(process.argv[2],['capacity','http://127.0.0.1:'+server.address().port+'/ahead'],{timeout:100000});
  assert.deepEqual(received,Array(10).fill(0));
  for(const size of [32,128]) assert.equal(capacity.stdout.split('capacity '+size+' bytes ').length,6);
  console.log(capacity.stdout.trim());
  received.length=validators.length=0;
  const xsx=await promisify(execFile)(process.argv[2],['xsx-capacity','http://127.0.0.1:'+server.address().port+'/xsx-capacity'],{timeout:35000});
  assert.deepEqual(received,[0,0,0]);
  assert.match(xsx.stdout,/empty producer resumed or claimed by direct reader/);
  assert.match(xsx.stdout,/suspended response released/);
  assert.match(xsx.stdout,/suspend during prefetch/);
  for(const cap of [128,256]) {
    const available=Number(new RegExp('capacity '+cap+' bytes ([0-9]+)').exec(xsx.stdout)?.[1]);
    assert.ok(available >= (cap-1)*1024*1024 && available <= cap*1024*1024);
  }
  console.log(xsx.stdout.trim());
  received.length=validators.length=0;
  const seeks=await promisify(execFile)(process.argv[2],['seek-stress','http://127.0.0.1:'+server.address().port+'/ahead'],{timeout:30000});
  // A send interrupted by the Windows stack may already have reached the
  // server. Only one repeat of the same, independently validated GET is legal.
  assert.equal(received[0],0);
  assert.equal(validators[0],undefined);
  let index=1;
  for(let i=1;i<=100;i++){
    const offset=(i*7919*997)%(large.length-65536);
    assert.equal(received[index++],offset);
    if(received[index]===offset)index++;
  }
  assert.equal(received.length,index);
  assert.ok(validators.slice(1).every(tag=>tag==='"stable"'));
  console.log(seeks.stdout.trim(),received.length,'requests');
  assert.match(seeks.stdout,/seek-stress passed/);
  for(const scenario of ['seek-index','seek-index-stall']){
    received.length=validators.length=0;
    const url='http://127.0.0.1:'+server.address().port+'/'+scenario;
    const {stdout}=await promisify(execFile)(process.argv[2],[scenario,url],{timeout:30000});
    assert.equal(stdout.trim(),scenario+' passed');
    let cursor=0;
    for(let i=0;i<48;i++){
      for(const offset of [0,large.length-15680,large.length-5500000]){
        assert.equal(received[cursor],offset);
        assert.equal(validators[cursor++],offset?'"stable"':undefined);
        if(offset && received[cursor]===offset) assert.equal(validators[cursor++],'"stable"');
      }
    }
    assert.equal(received.length,cursor);
    console.log(stdout.trim(),received.length,'requests');
  }
  for (const scenario of ['stall','stall-slow','stall-permanent','stall-cancel','stall-changed']) {
    received.length=validators.length=0;
    const url='http://127.0.0.1:'+server.address().port+'/'+scenario;
    const {stdout}=await promisify(execFile)(process.argv[2],[scenario,url],{timeout:12000});
    assert.ok(stdout.startsWith(scenario+' passed '));
    const offsets=['stall-slow','stall-cancel'].includes(scenario)?[0]:[0,65536];
    assert.deepEqual(received,offsets);
    assert.deepEqual(validators,offsets.map(offset=>offset?'"stable"':undefined));
    console.log(stdout.trim());
  }
  console.log('Media segments, validators and interrupted read passed.');
} finally {server.close();}
