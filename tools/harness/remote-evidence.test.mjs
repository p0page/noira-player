import {test} from 'node:test';
import assert from 'node:assert/strict';
import {assessAppMovie,subtitleOutput} from './app-movies.mjs';
import {acceptedStops,clockWindowEvidence,coherentClocks,hdrEvidence,playbackReturned,resumeEvidence,
  summarize,sustainedClockOffset} from './remote-evidence.mjs';

test('a ramp never moves a frozen audio clock or makes a raw negative position valid',()=>{
  const clocks=[{t:0,audio:500000,video:500000,frames:1,delay:0},
    {t:1,audio:500000,video:510000,frames:2,delay:10000}];
  assert.equal(clockWindowEvidence(clocks,24,{applied:true}).coherent,false);
  assert.equal(coherentClocks([{...clocks[0],audio:-1,delay:500001}],{applied:true}),false);
});

test('fixed-rate output can advance normally with a persistent signed clock offset',()=>{
  const rate=24000/1001;
  function clocks(ms) {
    return ms.map((lead,i)=>{
      const video=10000000+i*5420000;
      return {t:542*i,audio:video+lead*10000,video,frames:24+13*i};
    });
  }
  // Representative signed observations in ms, no source or session identifiers.
  const before=clocks([114,112,120,118,115,113,121,119,115,113,120,118,116,114,122,119,117,115,113,
    120,118,116,114,132,119,117,115,123,131,118,116,124,132,120,117,125,123,121,129,126,124,122,130,127]);
  assert.ok(coherentClocks(before));
  assert.deepEqual(sustainedClockOffset(before,rate),{samples:44,spanMs:23306,medianMs:119});
  const after=clocks([16,24,22,20,18,25,23,21,19,17,24,22,20,18,26,23,21,19,17,
    65,62,60,68,66,63,61,59,67,65,62,60,68,66,64,61,59,67,65,63,60,68,66,64,62,59,67,65,63,60,58]);
  assert.deepEqual(sustainedClockOffset(after,rate),{samples:31,spanMs:16260,medianMs:63});
  const recovered=clocks([93,49,47,44,44,52,50,47,63,8,6,3,19,17,5,3,21,18,16,14,22,10]);
  assert.equal(sustainedClockOffset(recovered,rate),undefined);
  const stable=clocks(Array.from({length:165},(_,i)=>2+i%13));
  assert.equal(sustainedClockOffset(stable,rate),undefined);
});

test('a shorter severe excursion is retained independently of the longest warning',()=>{
  const clocks=Array.from({length:19},(_,i)=>({
    t:500*i,frames:1+12*i,video:1e7+5e6*i,audio:1e7+5e6*i+(i>=5&&i<14?11e5:6e5)
  }));
  const result=clockWindowEvidence(clocks,24);
  assert.deepEqual(result.sustained,{samples:19,spanMs:9000,medianMs:60});
  assert.deepEqual(result.severe,{samples:9,spanMs:4000,medianMs:110});
  assert.equal(result.level,'severe');
  const gapped=clockWindowEvidence(clocks.slice(0,14).concat(clocks.slice(17)),24);
  assert.equal(gapped.coverage,'gapped');
  assert.deepEqual(gapped.severe,result.severe);
});

test('active assessments cannot clear a gap or suppress a proven failure in a short recording',()=>{
  const play=(times,offset)=>{
    const lines=['0 stream hevc 3840x2160 23.976'];
    for(const t of times){
      lines.push(t+' metrics '+t+' '+t*48+' '+(t+offset)*10000,
        t+' quality '+t*10000+' 0 0 10 0 40 42 0 0 Playing');
    }
    lines.push('40000 pause');
    return summarize({category:'sdr',lines,observation:{data:[]}});
  };
  const times=Array.from({length:21},(_,i)=>500+i*500);
  const failure=play(times.slice(0,9),110);
  assert.ok(failure.incomplete.includes('play-samples'));
  assert.ok(failure.issues.includes('play-sustained-offset'));
  const hole=play([...times.slice(0,10),...times.slice(14)],20);
  assert.ok(hole.incomplete.includes('play-clock-coverage'));
  assert.ok(!hole.issues.includes('play-sustained-offset'));
});

test('persistent offset must span live consecutive samples on one side of the frame tolerance',()=>{
  const clocks=Array.from({length:12},(_,i)=>({
    t:i*500,frames:12+12*i,video:2e6+5e6*i,audio:14e5+5e6*i
  }));
  const check=(values,rate=24)=>sustainedClockOffset(values,rate);
  assert.deepEqual(check(clocks.slice(0,9)),{samples:9,spanMs:4000,medianMs:-60});
  assert.equal(check(clocks.slice(0,8)),undefined);
  assert.equal(check(clocks,0),undefined);
  assert.equal(check(clocks,15),undefined); // within a single video frame
  assert.equal(check(clocks.map(c=>({...c,audio:c.video+500000})),60),undefined);
  assert.equal(check(clocks.map((c,i)=>({...c,audio:c.video+(i<6?600000:-600000)}))),undefined);
  for(const key of ['frames','t','video','audio']){
    const interrupted=structuredClone(clocks);
    interrupted[6][key]=interrupted[5][key];
    assert.equal(check(interrupted),undefined,key);
  }
  assert.equal(check(clocks.map((c,i)=>({...c,t:c.t+(i>=6?2500:0)}))),undefined);
});

test('an observed, advancing replay reports startup separately from resume correctness',()=>{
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
    assert.equal(replay(30000,numbered),true);
    assert.equal(replay(0,numbered),false);
  }
  assert.equal(replay(4000,true),true);
  const report=summarize({lines:['999 replay 100000000','1000 replay-request 100000000',
    '31000 replay-clock 105000000 105000000 15'],observation:{data:[]}});
  assert.ok(!report.issues.includes('resume-startup'));
  assert.notEqual(report.status,'pass'); // A single clock sample cannot prove progress.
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
test('slow seek timing is recorded separately from a correct landing',()=>{
  const check=(duration,recovery)=>summarize({category:'sdr',observation:{data:[]},
    lines:['1 seek 50000000','502 seek-start 150000000',(502+duration)+' seek-complete',
      '16000 landing first=150000000 recovery='+recovery]});
  for (const [duration,recovery] of [[12544,12543],[2001,50],[100,2001]]) {
    const row=check(duration,recovery);
    assert.equal(row.status,'unverified');
    assert.equal(row.seekCommandMs,duration);
    assert.equal(row.seekRecoveryMs,recovery);
    assert.ok(!row.issues.includes('seek-recovery'));
  }
  assert.ok(!check(2000,2000).issues.includes('seek-recovery'));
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
    assert.equal(check(raw.lines).status,'pass');
    for(const missing of ['10 source-pinned','60100 source-pinned','11 stream','12 display','60200 stream','60201 display']) {
      const lines=raw.lines.filter(l=>!l.startsWith(missing));
      assert.equal(check(lines).status,'unverified',missing);
    }
    const moved=raw.lines.filter(l=>!l.startsWith('60200 stream') && !l.startsWith('60201 display'))
      .flatMap(l=>l.startsWith('12 display')?[l,raw.lines.find(row=>row.startsWith('11 stream')).replace('11 ','13 '),l.replace('12 ','14 ')]:[l]);
    assert.equal(check(moved).status,'unverified');
    const duplicate=raw.lines.flatMap(l=>l.startsWith('60100 source-pinned')?[l,l]:[l]);
    assert.equal(check(duplicate).status,'unverified');
    const changed=raw.lines.map(l=>l.startsWith('60200 stream')?l.replace(/\d+x\d+/,'640x360'):l);
    assert.ok(check(changed).issues.includes('stream-changed'));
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
    const observation={data};
    const release={...summarize({...raw,observation}),input:'external-ui',actualPackage:true,
      detailPath:true,labAuthenticated:true,stops:true,internal:true,external:true,
      attempt:'a',configuration:'Release',identityVerified:true,sessionVerified:true,lastTicks:630000000};
    return assessAppMovie({...raw,run:'a',observation,release}).hdr;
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
  assert.equal(check(raw.lines.map(l=>l.replace('available=True active=True','available=False active=False'))).status,'unverified');
});

test('disabled DV5 fails normal regression and an unavailable extension is inconclusive',()=>{
  const source=stream.replace('Profile5','Unsupported');
  const lines=[...stages.map((s,i)=>i+' '+s),'9 lab-authenticated','10 console-search-input','11 '+source,'11 dv5-disabled','12 open-failed Failed'];
  const result=rows=>summarize({category:'dv',lines:rows,observation:{data:[]}}).status;
  assert.equal(result(lines),'fail');
  assert.equal(result(lines.filter(l=>!l.endsWith(' dv5-disabled'))),'fail');
  const missing=lines.map(l=>l.replace('dv5-disabled','dv5-extension-unavailable'));
  assert.equal(result(missing),'unverified');
});

test('caption rendering requires two dark controls, visible alternating cues and intact capture',()=>{
  const lines=['1000 subtitle-initial-off','5000 subtitle-on','10000 subtitle-off'];
  const sample=(luma,side=0)=>({data:['t 1250 1000',...Array.from({length:145},(_,i)=>{
    const t=i*100;
    return 's '+((t+250)*10000)+' '+luma(t)+' '+side;
  })]});
  const signal=t=>t>=5000&&t<10000?(Math.floor(t/1000)%2?420:115):0;
  const good=sample(signal);
  assert.equal(subtitleOutput(lines,good),true);
  assert.equal(subtitleOutput(lines,sample(()=>0)),false);
  assert.equal(subtitleOutput(lines,sample(t=>t>=5000?200:0)),false);
  assert.equal(subtitleOutput(lines,sample(t=>t>=5000&&t<10000?200:0)),undefined);
  assert.equal(subtitleOutput(lines,sample(signal,500)),undefined);
  assert.equal(subtitleOutput(lines.slice(1),good),undefined);
  good.data.splice(62,8);
  assert.equal(subtitleOutput(lines,good),undefined);
});
test('local replay cannot use legacy lab markers or another attempt as proof',()=>{
  const raw={run:'run',lines:['0 lab-authenticated'],scenario:'marked',observation:{data:[]},savedTicks:1000};
  assert.equal(assessAppMovie(raw).pause.status,'unverified');
  const release={status:'pass',attempt:'another',input:'external-ui',actualPackage:true,detailPath:true,labAuthenticated:true,
    internal:true,external:true,identityVerified:true,sessionVerified:true,configuration:'Release',lastTicks:1000,stops:true};
  assert.equal(assessAppMovie({...raw,release}).pause.status,'unverified');
});

test('replay checks each timestamp and each media clock against elapsed time',()=>{
  const {lines,observation}=video('sdr');
  const check=change=>{
    let i=0;
    const edited=lines.map(line=>{
      if(!line.includes(' replay-clock ')) return line;
      const [time,,video,audio,frames]=line.split(' ');
      const [t,v,a]=change(i++,+time,+video,+audio);
      return [t,'replay-clock',v,a,frames].join(' ');
    });
    return resumeEvidence(edited,observation);
  };
  assert.equal(check((i,t,v,a)=>[t,v+800000,a]),true);
  for(const both of [false,true]) {
    // Third through sixth samples still increase, with real motion and sound.
    assert.equal(check((i,t,v,a)=>[t,v+(both&&i>=2?300000000:0),a+(i>=2?300000000:0)]),false);
  }
  assert.equal(check((i,t,v,a)=>[i===2?t-500:t,v,a]),false,'duplicate timestamp');
  assert.equal(check((i,t,v,a)=>[t,v,a+3000000]),false,'constant 300 ms A/V skew');
  // A transient 450 ms lead leaves both endpoints, ordering and A/V skew valid.
  for(const audio of [true,false]) {
    assert.equal(check((i,t,v,a)=>i===2?[t,v+(audio?2250000:4500000),a+(audio?4500000:2250000)]:[t,v,a]),
      false,audio?'audio drift':'video drift');
  }
});

test('play, resume and seek require paired, synchronized samples throughout each window',()=>{
  const raw=video('sdr');
  const status=lines=>summarize({...raw,lines}).status;
  assert.equal(status(raw.lines),'pass');
  for(const t of [2000,34010,45060]) {
    const pair=t+' quality ';
    assert.notEqual(status(raw.lines.filter(line=>!line.startsWith(pair))),'pass','missing video at '+t);
    assert.notEqual(status(raw.lines.map(line=>line.replace(pair,(t+300)+' quality '))),'pass','unpaired at '+t);
    const skewed=raw.lines.map(line=>line.startsWith(pair)?line.replace(/quality (\d+)/,(_,v)=>'quality '+(+v+3000000)):line);
    assert.equal(status(skewed),'fail','300 ms video lead at '+t);
  }
});
