import {test} from 'node:test';
import assert from 'node:assert/strict';
import {requestedScope,select,gate,localGroups,remoteSlots,previewRequirements} from './policy.mjs';
import {targetId} from './identity.mjs';
import {recovered,withFault,soakMemory} from './app-movies.mjs';
import {createServer} from 'node:http';
import {once} from 'node:events';

test('each application case has one owner, narrow selectors reuse the same case',()=>{
  const full=select([],{full:true,qa:true});
  const owners=['core-dotnet','core-units','core-tools','web-types','private-scan','focus-logic','focus-native','focus-web','auth-layout','native-matrix',
    'routes-bridge','routes-live','routes-ui','playback-route','codec-matrix',...Object.keys(remoteSlots),...Object.values(localGroups).flat()];
  assert.deepEqual([...full.cases].sort(),owners.sort());
  assert.equal(owners.length,new Set(owners).size);
  for(const single of full.cases) {
    const qa=['playback-route','routes-live','routes-ui','private-scan'].includes(single);
    const plan=select([],{single,qa});
    assert.ok(plan.cases.includes(single));
    assert.ok(plan.cases.every(name=>full.cases.includes(name)));
  }
  assert.deepEqual(select([],{single:'focus-web'}).cases,['focus-native','focus-web']);
  assert.deepEqual(select([],{single:'auth-layout'}).cases,['auth-layout']);
  assert.deepEqual(select([],{module:'core'}).cases,['core-dotnet','core-units','core-tools','web-types','focus-logic']);
  assert.deepEqual(select([],{module:'routes'}).cases,['focus-logic','routes-bridge']);
  assert.deepEqual(select([],{module:'routes',qa:true}).cases,['focus-logic','routes-bridge','routes-live','routes-ui','playback-route']);
  assert.deepEqual(select([],{single:'remote-dv5',qa:true}).cases,['remote-dv5']);
  assert.ok(select(['src/NoiraPlayer.App/Views/PlaybackPage.Routes.cs']).cases.includes('routes-bridge'));
  assert.ok(!select([],{full:true}).cases.includes('routes-live'));
});

test('invalid filters cannot silently broaden into a real run',()=>{
  const parse=argv=>select([],requestedScope(argv.split(' ')));
  for(const args of ['--module no-such-suite','--case constructor','--module','--module routes --full',
    '--case routes-live','--module routes --case remote-hdr','--case playback-route',
    '--target qa --local-only','--target qa --target qa','--module focus --target qa'])
    assert.throws(()=>parse(args),args);
  assert.deepEqual(parse('--case=long-play --target qa').cases,['long-play']);
  assert.deepEqual(parse('--case=remote-dv5 --target qa').cases,['remote-dv5']);
});

test('codec matrix requires distinct verified playback attempts, including a real P5 path',()=>{
  const plan=select([],{single:'codec-matrix'});
  const rows=Object.entries(remoteSlots).map(([name,category])=>({
    case:name,category,attempt:category,status:'pass',build:'b',run:'r',actualPackage:true,
    internal:true,external:true,evidence:true,input:'external-ui',platform:'windows',configuration:'Release',
    identityVerified:true,sessionVerified:true,stops:true,packageHash:'b',detailPath:true,
    environment:'remote-emby',resume:true,dv5Path:category==='dv'?'video-processor':undefined
  }));
  const summary={case:'codec-matrix',validated:true,status:'pass',attempts:{...remoteSlots},evidence:true,build:'b',run:'r'};
  const evaluate=()=>gate(plan,[...rows,summary],'b','r').status;
  assert.equal(evaluate(),'pass');
  summary.attempts['remote-dv5']='hdr';
  assert.equal(evaluate(),'unverified');
  summary.attempts['remote-dv5']='dv';
  rows[2].dv5Path=undefined;
  assert.equal(evaluate(),'unverified');
  rows[2].status='fail';
  assert.equal(evaluate(),'fail');
});

test('a test resume receipt belongs to one QA account, endpoint and pinned source',()=>{
  const pin={itemId:'movie',sourceId:'cut-a'};
  const qa={serverUrl:'https://main.test/emby',username:'first'};
  const selection=targetId(pin,qa);
  assert.match(selection,/^[0-9A-F]{64}$/);
  assert.throws(()=>targetId(pin),/Missing QA identity/);
  assert.notEqual(selection,targetId(pin,{...qa,username:'second'}));
  assert.notEqual(selection,targetId(pin,{...qa,serverUrl:'https://other.test/emby'}));
  assert.notEqual(selection,targetId({...pin,sourceId:'cut-b'},qa));
  assert.equal(selection,targetId(pin,{...qa,password:'changed'}));
  assert.throws(()=>targetId(pin,{username:'first'}));
});

test('a recovery must follow an actual cut and transfer new bytes on the resumed range',()=>{
  const lines=['1035 pause','1140 seek','1500 replay'];
  const trace={originUtc:1000,events:[{request:0,offset:2097152,actualMs:12,disconnect:true}],
    requests:[{status:206,offset:0,bytes:2097152},{status:206,atMs:15,firstByteMs:17,offset:2097152,bytes:12345}]};
  assert.equal(recovered(trace,lines),true);
  assert.equal(recovered(trace,['1018 pause']),true);
  assert.equal(recovered(trace,['1017 pause',...lines]),false);
  assert.equal(recovered(trace,['1016 pause']),false);
  assert.equal(recovered(trace,[]),false);
  for(const bad of [{offset:0},{offset:2300000},{bytes:0},{status:200},{atMs:0},{offset:2097151},{firstByteMs:170},{firstByteMs:560}]){
    assert.equal(recovered({...trace,requests:[trace.requests[0],{...trace.requests[1],...bad}]},lines),false);
  }
});

test('preview checks required files only and lists missing pins without reading credentials',()=>{
  const env={exists:file=>file.endsWith('sdr-fixed.json'),hasConfig:()=>assert.fail('unexpected account lookup')};
  const full=previewRequirements(select([],{full:true}),env);
  assert.deepEqual(full.missing,['local-emby','explicit-qa-target','remote-hdr-pin','remote-dv5-pin']);
  assert.deepEqual(full.present,['remote-base-pin']);
  const route=previewRequirements(select([],{single:'playback-route',qa:true}),{...env,qa:true,hasConfig:()=>false});
  assert.deepEqual(route.missing,['qa-config']);
  assert.deepEqual(route.present,['remote-base-pin']);
});

test('the application proxy cuts only the selected movie and verifies a range retry',async t=>{
  const cut=2097152, size=cut+32768, sent=Buffer.alloc(size,17);
  const source=createServer((req,res)=>{
    if(!req.url.startsWith('/emby/Videos/75/stream.mkv')) return res.end('passthrough');
    const start=Number(req.headers.range?.match(/^bytes=(\d+)-$/)?.[1]);
    if(!Number.isInteger(start)||start<0||start>=size) return res.writeHead(416).end();
    res.writeHead(206,{'content-length':size-start,'content-range':'bytes '+start+'-'+(size-1)+'/'+size,etag:'"fixture"'});
    res.end(sent.subarray(start));
  });
  source.listen(0,'127.0.0.1');
  await once(source,'listening');
  t.after(()=>{source.close();source.closeAllConnections();});
  const base='http://127.0.0.1:'+source.address().port+'/emby';
  const movie='/Videos/75/stream.mkv?Static=true';
  // The normal movie travels through the same proxy code without injection.
  await withFault(base,'75',{url:base+movie,size,headers:{}},async port=>{
    const res=await fetch('http://127.0.0.1:'+port+'/emby'+movie,{headers:{Range:'bytes=0-'}});
    assert.deepEqual(Buffer.from(await res.arrayBuffer()),sent);
  },{ephemeral:true,disconnect:false});
  const {transport,pause}=await withFault(base,'75',{url:base+movie,size,headers:{}},async port=>{
    const proxy='http://127.0.0.1:'+port+'/emby';
    assert.equal(await (await fetch(proxy+'/Videos/76/stream.mkv')).text(),'passthrough');
    const first=await fetch(proxy+movie,{headers:{Range:'bytes=0-'}});
    assert.equal(first.status,206);
    await assert.rejects(first.arrayBuffer());
    const retry=await fetch(proxy+movie,{headers:{Range:'bytes='+cut+'-','If-Range':'"fixture"'}});
    assert.equal(retry.status,206);
    assert.deepEqual(Buffer.from(await retry.arrayBuffer()),sent.subarray(cut));
    // Use the proxy's monotonic clock. Its relative write times round to whole
    // milliseconds, so place the synthetic pause one tick after receipt.
    return {pause:Math.ceil(performance.timeOrigin+performance.now())+1};
  },{ephemeral:true});
  assert.equal(transport.requests.length,2);
  assert.equal(transport.requests[1].ifRange,true);
  assert.equal(recovered(transport,[pause+' pause']),true);
});

test('soak measures memory for the entire ten minutes, not just startup',()=>{
  const rows=Array.from({length:61},(_,i)=>i*10000+' memory '+(100+i)+' 170');
  rows.push('601000 pause');
  assert.deepEqual(soakMemory(rows),{samples:61,peakBytes:160,growthBytes:60,peakPermille:942,withinLimit:true});
  assert.equal(soakMemory(rows.slice(1)),null);
  assert.equal(soakMemory(rows.filter((_,i)=>i!==43)),null);
  assert.equal(soakMemory(rows.map(l=>l.replace('120 170','180 170'))).withinLimit,false);
});
