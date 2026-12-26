import {test} from 'node:test';
import assert from 'node:assert/strict';
import {requestedScope,select,gate,localGroups,remoteSlots,previewRequirements} from './policy.mjs';
import {verifyRoundTrip} from './suites.mjs';
import {targetId} from './identity.mjs';
import {recovered,withFault,soakMemory} from './app-movies.mjs';
import {createServer} from 'node:http';
import {once} from 'node:events';

test('each application case has one owner, narrow selectors reuse the same case',()=>{
  const full=select([],{full:true,qa:true});
  const owners=['focus-logic','focus-native','focus-web','auth-layout','native-matrix',
    'routes-bridge','routes-live','playback-route','codec-matrix',...Object.keys(remoteSlots),...Object.values(localGroups).flat()];
  assert.deepEqual([...full.cases].sort(),owners.sort());
  assert.equal(owners.length,new Set(owners).size);
  for(const single of full.cases) {
    const qa=['playback-route','routes-live'].includes(single);
    const plan=select([],{single,qa});
    assert.ok(plan.cases.includes(single));
    assert.ok(plan.cases.every(name=>full.cases.includes(name)));
  }
  assert.deepEqual(select([],{single:'focus-web'}).cases,['focus-native','focus-web']);
  assert.deepEqual(select([],{single:'auth-layout'}).cases,['auth-layout']);
  assert.deepEqual(select([],{module:'routes'}).cases,['focus-logic','routes-bridge']);
  assert.deepEqual(select([],{module:'routes',qa:true}).cases,['focus-logic','routes-bridge','routes-live','playback-route']);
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
  assert.deepEqual(parse('--case=remote-dv5 --target qa').cases,['remote-dv5']);
});

test('codec matrix requires distinct verified playback attempts, including a real P5 path',()=>{
  const plan=select([],{single:'codec-matrix'});
  const rows=Object.entries(remoteSlots).map(([name,category])=>({
    case:name,category,attempt:category,status:'pass',build:'b',run:'r',actualPackage:true,
    internal:true,external:true,evidence:true,input:'page-handler',detailPath:true,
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
  assert.notEqual(selection,targetId(pin));
  assert.notEqual(selection,targetId(pin,{...qa,username:'second'}));
  assert.notEqual(selection,targetId(pin,{...qa,serverUrl:'https://other.test/emby'}));
  assert.notEqual(selection,targetId({...pin,sourceId:'cut-b'},qa));
  assert.equal(selection,targetId(pin,{...qa,password:'changed'}));
  assert.throws(()=>targetId(pin,{username:'first'}));
});

test('the same route evidence requires both real output windows and advancing return clock',()=>{
  const lines=['0 route-added','1 replay-clock 699000000 700000000 21','10 route-open outbound 700000000 701000000','2510 route-verified outbound 726000000',
    '3000 route-open home 727000000 728000000','5500 route-verified home 753000000'];
  const data=['t 0 0'];
  for(let i=0;i<560;i++) data.push('a '+i*100000+' 50 480 0','v '+i*100000+' '+i);
  assert.equal(verifyRoundTrip({lines,observation:{data}}),true);
  for (const clock of ['701000000','728000000']) {
    const reset=lines.map(line=>line.replace(clock,'1000000'));
    assert.equal(verifyRoundTrip({lines:reset,observation:{data}}),false);
  }
  // An erroneous captured position and its first clock can agree with each
  // other while jumping away from the independently sampled previous stream.
  const check=trace=>verifyRoundTrip({lines:trace,observation:{data}});
  assert.equal(check(lines.map(l=>l.replace('753000000','728000001'))),false,'audio clock nearly stalled');
  assert.equal(check(lines.map(l=>l.replace('753000000','762000000'))),false,'audio clock advanced too fast');
  assert.equal(check(lines.map(l=>l.includes('route-open outbound') ? '10 route-open outbound 10000000 11000000' :
    l.includes('route-verified outbound') ? '2510 route-verified outbound 36000000' :
    l.includes('route-open home') ? '3000 route-open home 37000000 38000000' :
    l.includes('route-verified home') ? '5500 route-verified home 63000000' : l)),false,'restarted from one second');
  assert.equal(check(lines.map(l=>l.includes('route-open home') ? '3000 route-open home 1327000000 1328000000' :
    l.includes('route-verified home') ? '5500 route-verified home 1353000000' : l)),false,'jumped forward a minute');
  assert.equal(check(lines.filter(l=>!l.includes('replay-clock'))),false);
  assert.equal(check(lines.map(l=>l.replace('1 replay-clock','11 replay-clock'))),false);
  assert.equal(check(lines.map(l=>l.replace('753000000','3753000000'))),false);
  assert.equal(verifyRoundTrip({lines,observation:{data:data.slice(0,580)}}),false);
  assert.equal(verifyRoundTrip({lines:lines.slice(1),observation:{data}}),false);
  assert.equal(verifyRoundTrip({lines:lines.slice(0,-1),observation:{data}}),false);
});

test('a recovery must follow an actual cut and transfer new bytes on the resumed range',()=>{
  const lines=['1035 pause','1140 seek','1500 replay'];
  const trace={originUtc:1000,events:[{request:0,offset:2097152,actualMs:12,disconnect:true}],
    requests:[{status:206,offset:0,bytes:2097152},{status:206,atMs:15,firstByteMs:17,offset:2097152,bytes:12345}]};
  assert.equal(recovered(trace,lines),true);
  for(const bad of [{offset:0},{offset:2300000},{bytes:0},{status:200},{atMs:0},{offset:2097151},{firstByteMs:170},{firstByteMs:560}]){
    assert.equal(recovered({...trace,requests:[trace.requests[0],{...trace.requests[1],...bad}]},lines),false);
  }
});

test('preview checks required files only and lists missing pins without reading credentials',()=>{
  const env={exists:file=>file.endsWith('sdr-fixed.json'),hasConfig:()=>assert.fail('unexpected account lookup')};
  const full=previewRequirements(select([],{full:true}),env);
  assert.deepEqual(full.missing,['local-emby','remote-hdr-pin','remote-dv5-pin']);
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
  const {transport}=await withFault(base,'75',{url:base+movie,size,headers:{}},async port=>{
    const proxy='http://127.0.0.1:'+port+'/emby';
    assert.equal(await (await fetch(proxy+'/Videos/76/stream.mkv')).text(),'passthrough');
    const first=await fetch(proxy+movie,{headers:{Range:'bytes=0-'}});
    assert.equal(first.status,206);
    await assert.rejects(first.arrayBuffer());
    const retry=await fetch(proxy+movie,{headers:{Range:'bytes='+cut+'-','If-Range':'"fixture"'}});
    assert.equal(retry.status,206);
    assert.deepEqual(Buffer.from(await retry.arrayBuffer()),sent.subarray(cut));
    return {};
  });
  assert.equal(transport.requests.length,2);
  assert.equal(recovered(transport,[(Date.now()+1)+' pause']),true);
});

test('soak measures memory for the entire ten minutes, not just startup',()=>{
  const rows=Array.from({length:61},(_,i)=>i*10000+' memory '+(100+i)+' 170');
  rows.push('601000 pause');
  assert.deepEqual(soakMemory(rows),{samples:61,peakBytes:160,growthBytes:60,withinLimit:true});
  assert.equal(soakMemory(rows.slice(1)),null);
  assert.equal(soakMemory(rows.filter((_,i)=>i!==43)),null);
  assert.equal(soakMemory(rows.map(l=>l.replace('120 170','180 170'))).withinLimit,false);
});
