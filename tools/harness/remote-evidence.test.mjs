import {test} from 'node:test';
import assert from 'node:assert/strict';
import {assessAppMovie} from './app-movies.mjs';
import {acceptedStops,playbackReturned,checkConsole,hdrEvidence,confirmedPosition,interruptedPosition,resumeEvidence,summarize} from './remote-evidence.mjs';

test('a correct, moving replay after a long black screen is still a failed resume',()=>{
  function replay(wait,numbered) {
    const first=1000+wait;
    const lines=['999 replay 100000000','1000 replay-request 100000000'];
    const data=['t 0 0'];
    for(let i=0;i<6;i++) {
      const ticks=105000000+i*5000000;
      lines.push([first+500*i,'replay-clock',ticks,ticks,15+i*15].join(' '));
    }
    for(let i=0;i<75;i++) {
      const frame=315+i,stamp=Math.round((first+i*1000/30)*10000);
      data.push('v '+stamp+' '+(2048+2*(frame^(frame>>1))),'a '+stamp+' 10 480 0');
    }
    return resumeEvidence(lines,{data},numbered);
  }
  for(const numbered of [true,false]){
    assert.equal(replay(1100,numbered),true);
    assert.equal(replay(30000,numbered),false);
  }
  assert.equal(replay(4000,true),false);
  const report=summarize({lines:['999 replay 100000000','1000 replay-request 100000000',
    '31000 replay-clock 105000000 105000000 15'],observation:{data:[]}});
  assert.ok(report.issues.includes('resume-startup'));
  assert.equal(report.resumeToSampleMs,30000);
});

const pq='1 stream hevc 3840x2160 23.976 range=DolbyVisionWithHdr10Fallback primaries=bt2020 transfer=smpte2084 dv=True profile=8 compatibility=1 hdr10base=True';
const display='1 display status=On available=True active=True tenBit=True format=R10G10B10A2_UNORM swap=RGB_FULL_G2084_NONE_P2020 input=YCBCR_STUDIO_G2084_TOPLEFT_P2020 output=RGB_FULL_G2084_NONE_P2020 validated=True';
test('PQ base layer and validated 10-bit DXGI output are both required',()=>{
  assert.ok(hdrEvidence([pq,display,pq,display]));
  for (const bad of [display.replace('validated=True','validated=False'),display.replace('G2084_NONE_P2020','G22_NONE_P709'),
    display.replace('active=True','active=False'),display.replace('tenBit=True','tenBit=False')])
    assert.equal(hdrEvidence([pq,display,pq,bad]),false);
  assert.equal(hdrEvidence([pq,display]),false);
  assert.equal(hdrEvidence([pq,display,pq.replace('hdr10base=True','hdr10base=False'),display]),false);
});
test('DV without a compatible layer is not HDR10, even with an HDR desktop',()=>{
  const p5=pq.replace('DolbyVisionWithHdr10Fallback','DolbyVisionUnsupported').replace('profile=8','profile=5');
  assert.equal(hdrEvidence([p5,display,p5,display]),false);
  const report=summarize({category:'dv',lines:[p5,display,'2 open-failed Failed'],observation:{data:[]}});
  assert.equal(report.status,'fail');
  assert.deepEqual(report.issues,['open-failed']);
  assert.ok(report.incomplete.includes('pause'));
});
test('separates a rejected session from a missing search control without approving playback',()=>{
  for (const [event,state,issue] of [
    ['metadata-http 401','login','session-rejected-401'],
    ['session-missing','login','sign-in-required'],
    ['metadata-http 401','no-guide','search-entry-failed'],
    ['session-loaded','disabled','search-entry-failed'],
  ]) {
    const report=summarize({category:'hdr',observation:{data:[]},
      lines:['0 cold-start','1 web-ready','2 '+event,'3 search-entry-failed "'+state+'"']});
    assert.equal(report.status,'fail');
    assert.deepEqual(report.issues,[issue]);
    assert.ok(report.incomplete.includes('pipeline-not-observed'));
  }
});

test('stream metadata alone cannot pass a real run',()=>{
  const report=summarize({category:'hdr',lines:[pq,display,pq,display],observation:{data:[]}});
  assert.notEqual(report.status,'pass');
  assert.ok(report.incomplete.includes('play-samples'));
});
test('seek needs a fresh finite first frame, not just a completed command',()=>{
  const check=(...extra)=>summarize({category:'sdr',observation:{data:[]},
    lines:['1 seek 50000000','4 seek-complete',...extra]});
  for (const row of ['', '2 landing first=150000000 recovery=3', '5 landing first=NaN recovery=3',
    '5 landing first=150000000 recovery=Infinity']) {
    assert.ok(check(row).incomplete.includes('first-presentation'));
  }
  assert.ok(check('5 landing first=160000000 recovery=3').issues.includes('first-presentation'));
  const ok=check('5 landing first=150000000 recovery=3');
  assert.ok(![...ok.incomplete,...ok.issues].includes('first-presentation'));
});
test('a correct landing or longer observer window cannot hide a slow seek',()=>{
  const check=(duration,recovery)=>summarize({category:'sdr',observation:{data:[]},
    lines:['1 seek 50000000','502 seek-start 150000000',(502+duration)+' seek-complete',
      '16000 landing first=150000000 recovery='+recovery]});
  for (const [duration,recovery] of [[12544,12543],[2001,50],[100,2001]]) {
    const row=check(duration,recovery);
    assert.equal(row.status,'fail');
    assert.ok(row.issues.includes('seek-recovery'));
  }
  assert.ok(!check(2000,2000).issues.includes('seek-recovery'));
});
test('explicit QA resume accepts only a blocked play on the exact pinned account, item and source',()=>{
  const lines=['1 cold-start','2 qa-authenticated','3 route-added','4 card-click','5 progress-failed 320000000','6 play-click'];
  const raw={run:'one',category:'sdr',selection:'pin',lines};
  const resolve=updates=>confirmedPosition({...raw,...updates},'one','pin');
  assert.equal(resolve({}),320000000);
  for(const changes of [{run:'other'},{category:'hdr'},{selection:'different'},{scenario:'soak'},
    {lines:lines.slice(2)},{lines:lines.filter(x=>!x.endsWith('route-added'))},
    {lines:[...lines,'7 progress-failed 320000000']},{lines:[...lines,'7 bridge']},
    {lines:[...lines,'7 qa-login-failed']},{lines:[...lines,'7 metrics 10 22 320000000']},
    ...['0','-1','NaN','1.9','9007199254740993'].map(n=>({lines:[...lines.slice(0,4),'5 progress-failed '+n]}))])
    assert.equal(resolve(changes),undefined);
});

test('a wrong first video clock or a later audio jump cannot pass a confirmed QA excerpt',()=>{
  const raw=video('sdr'), start=320000000;
  const shift=line=>line.replace(/ (metrics \d+ \d+|quality|paused|resume|seek|replay|replay-request|landing first=)( ?)(\d+)\b/,
    (_,key,space,value)=>' '+key+space+(Number(value)+start))
    .replace(/ replay-clock (\d+) (\d+)/,(_,v,a)=>' replay-clock '+(+v+start)+' '+(+a+start));
  const lines=raw.lines.map(shift);
  lines.splice(lines.findIndex(l=>l.endsWith(' bridge')),0,'6 confirmed-start '+start);
  const check=trace=>summarize({...raw,lines:trace,confirmedStartTicks:start});
  assert.equal(check(lines).status,'pass');
  const zeroVideo=lines.map(l=>+l.split(' ')[0]<31010?l.replace(/ quality (\d+)/,(_,v)=>' quality '+(+v-start)):l);
  assert.notEqual(check(zeroVideo).status,'pass');
  for (const shift of [3e6,30e7]) {
    const jumped=lines.map(l=>+l.split(' ')[0]>1000?l.replace(/( metrics \d+ \d+ )(\d+)/,(_,k,v)=>k+(+v+shift)):l);
    assert.notEqual(check(jumped).status,'pass');
  }
  assert.notEqual(check(lines.filter(l=>!l.startsWith('1000 quality'))).status,'pass');
});

test('reported QA starting clock must agree with both the confirmed launch and the first media sample',()=>{
  const check=lines=>summarize({lines,category:'sdr',confirmedStartTicks:320000000,observation:{data:[]}}).incomplete;
  const before=['1 confirmed-start 320000000','2 bridge','3 navigated'];
  assert.ok(!check([...before,'4 metrics 3 33 325000000','4 quality 324900000']).includes('confirmed-start'));
  for(const lines of [before,['1 bridge','2 metrics 3 33 325000000'],[...before,'4 metrics 3 33 1000000'],
    [...before,'4 metrics 3 33 385000000'],['1 confirmed-start 1000000',...before.slice(1),'4 metrics 3 33 325000000']])
    assert.ok(check(lines).includes('confirmed-start'));
});

test('recovery of an interrupted test is scoped to the same recent slot and last real clock',()=>{
  const raw={category:'sdr',selection:'s',run:'r',lines:['1000 metrics 99 2100 486300000',
    '1010 seek 486200000','1020 page-input seek GamepadDPadRight','1800 seek-start 586200000','16000 seek-failed timeout']};
  const recover=(overrides,now=17000)=>interruptedPosition({...raw,...overrides},'r','sdr','s',now);
  assert.equal(recover({}),486300000);
  for (const changes of [{category:'hdr'},{selection:'other'},{run:'different'},
    {lines:raw.lines.slice(1)},{lines:[...raw.lines,'17000 returned']},
    {lines:['1000 metrics 99 2100 800000000',...raw.lines.slice(1)]}])
    assert.equal(recover(changes),undefined);
  assert.equal(recover({},2000000),undefined);
});

const rgb='RGB_FULL_G2084_NONE_P2020';
const processor='display status=On available=True active=True tenBit=True format=R10G10B10A2_UNORM '+
  'swap='+rgb+' input='+rgb+' output='+rgb+' validated=True';
const shader=processor.replace('validated=True','validated=False');
const stream='stream hevc 3840x1920 23.976 range=DolbyVisionProfile5 dv=True profile=5 compatibility=0 hdr10base=False';
const stages=['cold-start','web-ready','session-loaded','search-entry','search','card-click','play-click','bridge','navigated'];

// Build two distinct opens, three measured windows and independent observer data.
function playback() {
  const lines=stages.map((s,i)=>i+' '+s);
  const mark=(t,event)=>lines.push(t+' '+event);
  const quality=ticks=>'quality '+ticks+' 0 0 1 0 41.6 41.6 0 0 Playing';
  const samples=(start,seconds,position)=>{
    for(let i=0;i<=seconds*2;++i) {
      const t=start+i*500;
      mark(t,'metrics '+[15*i,24000*i,position+i*5000000].join(' '));
      mark(t,quality(position+i*5000000));
    }
  };
  mark(10,'source-pinned');mark(11,stream);mark(12,processor);
  samples(1000,30,0);
  mark(31010,'pause');mark(31015,'page-input pause GamepadA');mark(31020,'paused 300000000');
  mark(33000,'resume 300000000');mark(33001,'page-input resume GamepadA');
  samples(33010,10,300000000);
  mark(43020,'seek 400000000');
  for (const [i,dir] of ['Right','Right','Left'].entries()) mark(43021+i*120,'page-input seek GamepadDPad'+dir);
  mark(44000,'seek-start');mark(44050,'seek-complete');mark(44051,'landing first=500000000 recovery=50');
  samples(44060,10,500000000);
  mark(54100,'stop-report accepted play');mark(54200,'return-focus');mark(54400,'return-key');
  mark(60000,'replay 600000000');mark(60001,'replay-request 600000000');
  mark(60100,'source-pinned');mark(60200,stream);mark(60201,processor);
  for(let i=1;i<=6;++i) {
    const ticks=600000000+i*5000000;
    mark(60100+i*500,'replay-clock '+[ticks,ticks,15*i].join(' '));
    mark(60100+i*500,quality(ticks));
  }
  mark(63500,'stop-report accepted replay');mark(63700,'returned');
  const data=['t 0 0'];
  for(let t=0;t<=64000;t+=40) data.push('v '+t*10000+' '+t,'a '+t*10000+' 10 480 0');
  return {lines,category:'dv',observation:{data}};
}

function video(category) {
  const raw=playback();
  if(category==='dv') return raw;
  const source=category==='hdr'?pq.slice(2):'stream h264 1920x1080 30.000 range=Sdr primaries=bt709 transfer=bt709 dv=False';
  const output=category==='hdr'?display.slice(2):'display status=Off active=False swap=RGB_FULL_G22_NONE_P709';
  return {...raw,category,lines:raw.lines.map(l=>l.replace(stream,source).replace(processor,output))};
}

test('SDR and HDR require matching source, stream, display and pin evidence on each open',()=>{
  for(const category of ['sdr','hdr']) {
    const raw=video(category);
    const check=lines=>summarize({...raw,lines});
    const xbox=lines=>checkConsole(['0 lab-authenticated','0 console-search-input',...lines],false,category);
    assert.equal(check(raw.lines).status,'pass');
    assert.equal(xbox(raw.lines).path,category);
    for(const missing of ['10 source-pinned','60100 source-pinned','11 stream','12 display','60200 stream','60201 display']) {
      const lines=raw.lines.filter(l=>!l.startsWith(missing));
      assert.equal(check(lines).status,'unverified',missing);
      assert.throws(()=>xbox(lines));
    }
    const moved=raw.lines.filter(l=>!l.startsWith('60200 stream') && !l.startsWith('60201 display'))
      .flatMap(l=>l.startsWith('12 display')?[l,raw.lines.find(row=>row.startsWith('11 stream')).replace('11 ','13 '),l.replace('12 ','14 ')]:[l]);
    assert.equal(check(moved).status,'unverified');
    const duplicate=raw.lines.flatMap(l=>l.startsWith('60100 source-pinned')?[l,l]:[l]);
    assert.equal(check(duplicate).status,'unverified');
    const changed=raw.lines.map(l=>l.startsWith('60200 stream')?l.replace(/\d+x\d+/,'640x360'):l);
    assert.ok(check(changed).issues.includes('stream-changed'));
    assert.throws(()=>xbox(changed));
    for(const field of ['60200 stream','60201 display']) {
      const bad=raw.lines.map(l=>l.startsWith(field)?l.replace('range=','range=Wrong').replace('swap=','swap=Wrong'):l);
      assert.equal(check(bad).status,'fail');
    }
  }
});

test('two asynchronous stop receipts survive replay and return, never substitute for each other',()=>{
  for(const category of ['sdr','hdr','dv']) {
    const raw=video(category);
    const check=lines=>summarize({...raw,lines}).status;
    const pending=raw.lines.filter(l=>!l.includes(' stop-report '));
    assert.ok(playbackReturned(pending));
    assert.equal(acceptedStops(pending),false);
    const play='64500 stop-report accepted play',replay='64000 stop-report accepted replay';
    const late=[...pending,replay,play];
    assert.ok(playbackReturned(late) && acceptedStops(late));
    assert.equal(check(late),'pass');
    assert.equal(checkConsole(['0 lab-authenticated','0 console-search-input',...late],false,category).segments.length,3);
    for(const bad of [[...pending,replay],[...pending,replay,replay],[...late,play],
        [...pending,replay,'64500 stop-report accepted'],[...pending,play,'65000 stop-report rejected replay'],
        [...late,'65000 unexpected'],['0 stop-report accepted replay',...pending,play]])
      assert.notEqual(check(bad),'pass');
  }
});

test('local PQ highlights use the first uninterrupted play window on the observer clock',()=>{
  const raw={...video('hdr'),scenario:'pq',savedTicks:630000000};
  raw.lines.splice(1,0,'0 lab-authenticated');
  const qpc=125000,utc=17000;
  const check=keep=>{
    const data=['t '+qpc+' '+utc];
    for(let t=0;t<=64000;t+=40) {
      const clock=(t+qpc-utc)*10000;
      data.push('v '+clock+' '+t,'a '+clock+' 10 480 0');
      if(keep(t) && ((t>=1000 && t<=31000) || (t>=33000 && t<=43000) ||
          (t>=44060 && t<=54060) || (t>=60600 && t<=63100))) data.push('p '+clock+' 12 0.01');
    }
    return assessAppMovie({...raw,observation:{data}}).hdr;
  };
  assert.equal(check(()=>true).status,'pass');
  // A real 400 ms gap in the opening play is still a failure even with intact
  // audio and motion, and highlights from a later window cannot fill it.
  const gap=check(t=>t<12000 || t>12400);
  assert.equal(gap.detailPath,true);
  assert.equal(gap.status,'fail');
  assert.equal(check(t=>t>=33000).status,'fail');
});

test('normal remote playback needs pure DV5 and verified hardware RGB output on both opens',()=>{
  const raw=playback();
  const check=lines=>summarize({...raw,lines});
  assert.equal(check(raw.lines).status,'pass');
  assert.equal(check(raw.lines).dv5Path,'video-processor');
  const scaled=raw.lines.flatMap(l=>l.endsWith(processor)?
    [l.replace(processor,shader),l.replace(processor,'rgb-shader-scale')]:[l]);
  assert.equal(check(scaled).status,'pass');
  assert.equal(check(scaled).dv5Path,'rgb-shader-scale');
  assert.equal(check(scaled.filter(l=>!l.startsWith('60201 rgb-'))).status,'fail');
  for(const [stamp,from,to] of [
    [11,'profile=5','profile=8'],[60200,'profile=5','profile=8'],[60200,'compatibility=0','compatibility=1'],
    [60200,'hdr10base=False','hdr10base=True'],[60200,'Profile5','WithHdr10Fallback'],[60200,'hevc','h264'],
    [60201,'active=True','active=False'],[60201,rgb,'RGB_FULL_G22_NONE_P709'],
    [12,processor,shader],[60600,'1 0 41.6','0 1 41.6'],[1000,'1 0 41.6','0 1 41.6']
  ]) assert.equal(check(raw.lines.map(l=>l.startsWith(stamp+' ')?l.replace(from,to):l)).status,'fail',stamp+' '+to);
  for(const missing of ['10 source-pinned','60100 source-pinned','60200 stream','60201 display','63500 stop-report','54100 stop-report'])
    assert.equal(check(raw.lines.filter(l=>!l.startsWith(missing))).status,'unverified',missing);
  assert.equal(check(raw.lines.filter(l=>!l.includes(' quality ') || +l.split(' ')[0]<60000)).status,'unverified');
  assert.throws(()=>checkConsole(raw.lines));
  const xbox=['0 lab-authenticated','0 console-search-input',...raw.lines];
  assert.equal(checkConsole(xbox).path,'video-processor');
  assert.throws(()=>checkConsole(xbox,false,'hdr'));
  assert.throws(()=>checkConsole(xbox,false,'sdr'));
  assert.throws(()=>checkConsole(xbox,false,'unknown'));
  assert.equal(check(raw.lines.map(l=>l.replace('available=True active=True','available=False active=False'))).status,'unverified');
});

test('only intentional disabled control accepts explicit P5 rejection without presentation',()=>{
  const source=stream.replace('Profile5','Unsupported');
  const lines=[...stages.map((s,i)=>i+' '+s),'9 lab-authenticated','10 console-search-input','11 '+source,'11 dv5-disabled','12 open-failed Failed'];
  const result=rows=>summarize({category:'dv',lines:rows,observation:{data:[]}}).status;
  assert.equal(result(lines),'unverified');
  assert.equal(result(lines.filter(l=>!l.endsWith(' dv5-disabled'))),'fail');
  const missing=lines.map(l=>l.replace('dv5-disabled','dv5-extension-unavailable'));
  assert.equal(result(missing),'unverified');
  assert.throws(()=>checkConsole(missing,true));
  assert.equal(checkConsole(lines,true).path,'unsupported');
  assert.throws(()=>checkConsole(lines));
  for(const row of [processor,'system-suspending','metrics 1 1 1','rgb-shader-scale'])
    assert.throws(()=>checkConsole([...lines.slice(0,-1),'11 '+row,lines.at(-1)],true));
  for(const invalid of [source.replace('profile=5','profile=8'),stream])
    assert.throws(()=>checkConsole(lines.map(l=>l.replace(source,invalid)),true));
  for(const event of ['lab-authenticated','console-search-input','open-failed Failed'])
    assert.throws(()=>checkConsole(lines.filter(l=>!l.endsWith(event)),true));
});
