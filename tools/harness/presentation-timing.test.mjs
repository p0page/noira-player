import {test} from 'node:test';
import assert from 'node:assert/strict';
import {coversPresentation,parsePresentation, labPresentation, summarizePresentation} from './presentation-timing.mjs';

const row='5 1 36 33 32 32 31 59.940 8.500 9.250 40.000 -36.125';
const valid=parsePresentation(row.split(' '));
const sample=(changes={})=>({presentation:{...valid,delayMs:0,...changes}});

test('clock-only tails and repeated presentation counters cannot extend a measurement',()=>{
  const seq=Array.from({length:17},(_,i)=>({ms:2000+i*250,...sample({
    submitted:36+6*i,matched:33+6*i,estimated:32+6*i
  })}));
  assert.ok(coversPresentation(seq,2000,6000));
  for(const last of [{ms:6000},{ms:6000,...sample()}]) {
    const stale=summarizePresentation([seq[0],last]);
    assert.equal(stale.state,'unavailable');
    assert.equal(stale.outputLeadMs,null);
    assert.equal(stale.windowMatched,0);
  }
  const hole=seq.map((s,i)=>i>=6&&i<=9?{ms:s.ms}:s);
  assert.equal(summarizePresentation(hole).estimateSamples,7);
  assert.equal(coversPresentation(hole,2000,6000),false);
  assert.equal(coversPresentation(seq.slice(0,8),2000,6000),false);
  assert.equal(coversPresentation(seq.slice(3),2000,6000),false);
  assert.equal(coversPresentation(seq.map(({ms})=>({ms,...sample()})),2000,6000),false);
  const videoOnly=summarizePresentation([seq[0],{ms:2501,...sample({matched:34})}]);
  assert.equal(videoOnly.state,'partial');
  assert.equal(videoOnly.outputLeadMs,null);
});

test('presentation rows only admit finite numeric tuples with possible counters',()=>{
  assert.equal(valid.outputLeadMs,-36.125);
  assert.ok(parsePresentation(row.replace('8.500','-0.420').split(' ')));
  for(const [index,value] of [[0,'0'],[1,'17'],[2,'32'],[3,'31'],[4,'34'],[5,'33'],[6,'33'],
    [7,'NaN'],[8,'10'],[9,'-2'],[10,'0'],[11,'Infinity'],[11,'0x10'],[11,'1\n2'],[12,'extra']]) {
    const args=row.split(' ');
    args[index]=value;
    assert.equal(parsePresentation(args),undefined);
  }
  assert.equal(parsePresentation(row.split(' ').slice(0,-1)),undefined);
});

test('an unattached chain or an expired window is unknown, never a zero-latency result',()=>{
  assert.equal(summarizePresentation([{}]),undefined);
  const stale=parsePresentation('5 1 45 33 32 0 0 0 0 0 0 0'.split(' '));
  const s=summarizePresentation([sample(),{presentation:{...stale,delayMs:0}}]);
  assert.equal(s.state,'unavailable');
  assert.equal(s.matched,33);
  assert.equal(s.returnToDisplayMs,null);
  assert.equal(s.outputLeadMs,null);
  const videoOnly=parsePresentation('1 0 8 8 0 8 0 0 -1 8 0 0'.split(' '));
  const p=summarizePresentation([{presentation:videoOnly}]);
  assert.equal(p.state,'partial');
  assert.equal(p.queueLimit,null);
  assert.equal(p.refreshHz,null);
  assert.equal(p.returnToDisplayMs,-1);
  assert.equal(p.outputLeadMs,null);
});

test('cumulative counters, fresh observations and manual correction are independent',()=>{
  const a=sample({delayMs:100,outputLeadMs:-110});
  const b=sample({delayMs:100,submitted:48,matched:45,estimated:44,outputLeadMs:-90});
  const result=summarizePresentation([a,a,b]);
  assert.equal(result.displaySamples,2);
  assert.equal(result.estimateSamples,2);
  assert.equal(result.matched,45);
  assert.equal(result.outputLeadMs,-100);
  assert.equal(result.residualMs,0);
  for(const last of [sample({generation:6}),sample({queueLimit:3}),sample({delayMs:-100}),sample()]){
    const r=summarizePresentation([b,last]);
    assert.equal(r.epochs,2);
    assert.equal(r.displaySamples,1);
    assert.equal(r.outputLeadMs,-36.125);
  }
});

test('native lab binds the delay and presentation only to the matching sample',()=>{
  const sample={ms:125};
  labPresentation('labDelay 123 1000000',sample);
  labPresentation('labPresentation 124 '+row,sample);
  assert.deepEqual(sample,{ms:125});
  labPresentation('labDelay 125 -300000',sample);
  labPresentation('labPresentation 125 '+row,sample);
  const p=summarizePresentation([sample]);
  assert.equal(p.state,'measured');
  assert.equal(p.appliedDelayMs,-30);
  assert.equal(p.residualMs,-66.125);
});
