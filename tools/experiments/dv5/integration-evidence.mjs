import assert from 'node:assert/strict';
import {summarize,resumeClocks} from '../../harness/remote-evidence.mjs';

export function checkDv5(evidence, expectDisabled = false) {
  const report = summarize(evidence);
  return verify(evidence, report, expectDisabled, false);
}

// Xbox has native clocks and Dev Portal snapshots, no desktop audio/video observer.
// Keep the desktop result unverified and require all native gates independently.
export function checkConsole(lines, expectDisabled = false) {
  const evidence = {category:'dv', lines, observation:{data:[],error:'no-desktop-observer'}};
  const report = summarize(evidence);
  assert(lines.some(l=>l.endsWith(' console-search-input')));
  const path = verify(evidence, report, expectDisabled, true);
  return {path, startupToSampleMs:report.startupToSampleMs, seekMs:report.seekMs, landing:report.landing,
    segments:report.segments.map(({name,advanceMs,frames,drops,maxGapMs,p99Ms})=>({name,advanceMs,frames,drops,maxGapMs,p99Ms}))};
}

function verify(evidence, report, expectDisabled, consoleTrace) {
  assert.equal(report.category, 'dv');
  const {lines} = evidence;
  for (const stage of ['cold-start','lab-authenticated','session-loaded','search','card-click','play-click','bridge','navigated'])
    assert(lines.some(l=>l.endsWith(' '+stage)), 'Missing '+stage);
  const streams = lines.filter(l=>l.includes(' stream '));
  assert(streams.length && streams.every(l=>l.includes(' stream hevc ') &&
    l.endsWith(' dv=True profile=5 compatibility=0 hdr10base=False')), 'Expected only pure DV5 observations');
  if (expectDisabled) {
    assert.equal(report.status,'fail');
    assert.deepEqual(report.issues,['open-failed']);
    assert(lines.at(-1)?.endsWith(' open-failed Failed'));
    assert(streams.every(l=>l.includes(' range=DolbyVisionUnsupported ')));
    assert(!lines.some(l=>/ (metrics|quality|display|rgb-shader-scale|system-suspending)\b/.test(l)));
    return 'unsupported';
  }
  if (consoleTrace) {
    assert.equal(report.status,'unverified');
    assert.deepEqual(report.issues,[]);
    assert.deepEqual(report.incomplete,['actual-resume','observer','play-output','resume-output','seek-output']);
    assert(resumeClocks(lines), 'Missing advancing replay clocks');
    for (const segment of report.segments) {
      assert(segment.advanceMs >= (segment.name==='play' ? 30000 : 9000));
      assert(segment.frames >= segment.advanceMs * 0.023, 'Below 23 fps');
    }
  } else {
    assert.equal(report.status,'pass','Remote playback did not pass all original checks');
    assert(report.resume && !report.incomplete.length && !report.issues.length);
  }
  assert(streams.length>=2 && streams.every(l=>l.includes(' range=DolbyVisionProfile5 ')));
  assert(!lines.some(l=>l.includes(' system-suspending')));
  assert.equal(lines.filter(l=>l.endsWith(' stop-report accepted')).length,2);
  assert(lines.at(-1).endsWith(' returned'));
  return checkOutput(lines, streams.length);
}

export function checkOutput(lines, streamCount) {
  const displays = lines.filter(l=>l.includes(' display '));
  assert(streamCount>=2);
  assert.equal(displays.length,streamCount);
  const rgb = 'RGB_FULL_G2084_NONE_P2020';
  const shaderCount = lines.filter(l=>l.endsWith(' rgb-shader-scale')).length;
  assert(displays.every(l=>l.includes('status=On available=True active=True tenBit=True format=R10G10B10A2_UNORM') &&
    l.includes('swap='+rgb+' input='+rgb+' output='+rgb+' ')), 'Missing PQ RGB output');
  assert((!shaderCount && displays.every(l=>l.endsWith(' validated=True'))) ||
    (shaderCount===displays.length && displays.every(l=>l.endsWith(' validated=False'))),
    'Unconfirmed output path');
  const counters = lines.filter(l=>l.includes(' quality ')).map(l=>l.split(' '));
  assert(counters.length>0 && counters.every(r=>+r[5]>0 && +r[6]===0), 'Hardware decode required');
  return shaderCount ? 'rgb-shader-scale' : 'video-processor';
}
