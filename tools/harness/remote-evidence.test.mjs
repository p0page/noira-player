import {test} from 'node:test';
import assert from 'node:assert/strict';
import {hdrEvidence,interruptedPosition,summarize} from './remote-evidence.mjs';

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
