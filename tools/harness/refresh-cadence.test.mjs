import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFrameTrace,matchDisplays,cadence32} from './refresh-cadence.mjs';

const hz=60000/1001;
// Each row reports the preceding frame, so the final submission is unobserved.
function trace(gaps) {
  const refresh=[1000];
  for(const n of gaps) refresh.push(refresh.at(-1)+n);
  const frames=Array.from({length:refresh.length+1},(_,i)=>{
    const stamp=n=>500000+Math.round((n-1000)*1e6/hz);
    const pts=Math.round(i*1001/24)*10000;
    const dec=stamp(refresh[i]??refresh.at(-1)+2)-10000;
    return {dec,sub:dec+1000,ret:dec+2000,observedAt:dec+2500,
      segment:1,submittedId:i+10,displayedId:i+9,presentRefresh:refresh[i-1],syncRefresh:refresh[i-1],
      syncQpc:i?stamp(refresh[i-1]):0,matched:i>0,disjoint:false,locked:false,
      manual:0,hdr:1,queue:1,audio:pts,pts,engineUs:40000,fpsE6:23976024};
  });
  return {frames,frequency:1e6};
}

test('Xbox 01BH refresh intervals, continuous timestamps and a missing final observation',()=>{
  // Refresh deltas from PresentationTimingTests.cpp, with synthetic consecutive PTS.
  const run=trace([3,3,2,3,2,2,3,3,2,2,3,3,2]);
  const rows=matchDisplays(run);
  assert.equal(rows.filter(r=>r.display).length,14);
  assert.deepEqual(cadence32(rows,hz),{
    state:'partial',possible:13,checked:12,missing:1,conflicts:0,irregular:5,breaks:0,
    rate:5/12,lower:5/13,upper:6/13
  });
});

test('both 3:2 phases work, a sum of five alone does not, and unlocked frames still count',()=>{
  for(const [x,y,bad] of [[2,3,0],[3,2,0],[2,2,1],[3,3,1],[1,4,1],[4,1,1]]) {
    const rows=matchDisplays(trace([x,y])).slice(0,3);
    const c=cadence32(rows,hz);
    assert.equal(c.irregular,bad);
    assert.equal(c.checked,1);
    assert.equal(c.state,'complete');
  }
});

test('reject gaps, duplicate or indirect observations without splicing the surrounding frames',()=>{
  for(const change of [{matched:false},{disjoint:true},{displayedId:11},{syncRefresh:99},
    {syncQpc:1},{syncQpc:90000000},{submittedId:88}]) {
    const run=trace([3,2,3,2]);
    Object.assign(run.frames[3],change);
    const score=cadence32(matchDisplays(run),hz);
    assert.equal(score.possible,4);
    assert.equal(score.checked,0);
    assert.equal(score.rate,null);
    assert.equal(score.state,'unavailable');
    assert.equal(score.upper,1);
  }
});

test('never score across a seek, a PTS jump, a manual transition, or an incompatible refresh rate',()=>{
  const rows=matchDisplays(trace([3,2,3,2,3,2])).slice(0,6);
  for(const key of ['segment','manual','pts','hdr','queue']) {
    const split=rows.map((r,i)=>i<3?r:{...r,[key]:r[key]+1000000});
    const score=cadence32(split,hz);
    assert.equal(score.possible,2);
    assert.equal(score.breaks,1);
    assert.equal(score.irregular,0);
  }
  for(const rate of [60,0,undefined,120]) assert.equal(cadence32(rows,rate).state,'unsupported');
  assert.equal(cadence32([{...rows[0],fpsE6:24e6}],hz).state,'unsupported');
  assert.equal(cadence32([],hz).upper,null);
});

test('a counter and QPC disagreement excludes only the two windows sharing the disputed interval',()=>{
  // Xbox batch 45, AH and AS. Counts 3 and 2 accompanied by ~4 and ~3 refreshes.
  for(const [count,us] of [[3,66753],[2,50047]]) {
    const rows=matchDisplays(trace([2,3,count,2,3])).slice(0,6);
    const shift=us-(rows[3].display.at-rows[2].display.at);
    for(const row of rows.slice(3)) row.display.at+=shift;
    const score=cadence32(rows,hz);
    assert.equal(score.possible,4);
    assert.equal(score.checked,2);
    assert.equal(score.missing,2);
    assert.equal(score.conflicts,2);
    assert.equal(score.irregular,0);
    assert.equal(score.upper,0.5);
  }
});

test('estimate belongs to the submission and manual delay is removed exactly once',()=>{
  const run=trace([3,2,3,2]);
  for(const r of run.frames) r.manual=1000000;
  run.frames[1].audio=-1;
  run.frames[2].engineUs=0;
  run.frames[3].engineUs=151000;
  const rows=matchDisplays(run);
  assert.equal(rows[0].decisionMs,10);
  assert.equal(rows[0].returnMs,8);
  assert.equal(rows[0].outputLeadMs,-30);
  assert.equal(rows[0].residualMs,70);
  assert.ok(rows.slice(1,4).every(r=>r.outputLeadMs===undefined));
  assert.equal(rows[4].outputLeadMs,-30);
  assert.equal(rows[5].outputLeadMs,undefined);
  assert.equal(cadence32(rows,hz).checked,3);
});

test('trace framing and monotonic submission times fail closed',()=>{
  const row='f 20 21 22 0 0 0 0 1 0 0 0 0 0 23 0 0 1 1 2 0 0 0 0 23976023 0 0 0 0 0';
  const valid='h 1000000 1 1\n'+row+'\ndone 1';
  assert.equal(readFrameTrace(valid).frames.length,1);
  for(const s of [valid.slice(0,-6),valid.replace('done 1','done 2'),valid.replace('20','NaN'),
    valid.replace('21 22','25 22'),valid.replace(' 23 ',' 18 '),valid+'\nextra'])
    assert.throws(()=>readFrameTrace(s));
});
