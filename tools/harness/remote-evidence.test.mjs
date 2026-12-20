import {test} from 'node:test';
import assert from 'node:assert/strict';
import {hdrEvidence,summarize} from './remote-evidence.mjs';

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
