import {test} from 'node:test';
import assert from 'node:assert/strict';
import {outputRecovery} from './output-recovery.mjs';

function attempt(trial='seek',n=16){
  const samples=Array.from({length:n},(_,i)=>({
    t:1000+i*500,audio:1e7+i*5e6,video:1.1e7+i*5e6,frames:100+i*12,
    presentation:{queueLimit:1,generation:2,submitted:100+i*12,matched:99+i*12,
      estimated:98+i*12,windowEstimated:32,engineMs:42,delayMs:100,outputLeadMs:-100}
  }));
  return {trial,profile:'same-hardware-input-mode',healthy:true,steadyAtMs:2000,eventMs:500,samples};
}
function controls(){
  return ['first','second','third'].map((name,i)=>{
    const r=attempt(name);
    for(const s of r.samples)s.presentation.outputLeadMs+=i-1;
    r.samples[0].presentation.outputLeadMs=150;
    return r;
  });
}

test('entry, four-second confirmation and later excursions are distinct',()=>{
  const r=attempt();
  r.samples[0].presentation.outputLeadMs=-15;
  r.samples[12].presentation.outputLeadMs=-120;
  const m=outputRecovery(r,controls());
  assert.equal(m.state,'measured');
  assert.deepEqual([m.minMs,m.maxMs],[-1,1]);
  assert.deepEqual([m.entryMs,m.confirmedMs,m.relapseMs,m.gapAfterMs],[1000,5000,6500,null]);
  // Crossing a gap after confirmation leaves later observations separate.
  r.samples[12].presentation=undefined;
  const gap=outputRecovery(r,controls());
  assert.deepEqual([gap.relapseMs,gap.gapAfterMs],[null,6500]);
});

test('later epochs cannot create a relapse or erase one before the gap',()=>{
  const r=attempt();
  for(const row of r.samples.slice(10)){
    row.presentation.generation++;
    row.presentation.outputLeadMs=100;
  }
  const next=outputRecovery(r,controls());
  assert.deepEqual([next.confirmedMs,next.gapAfterMs,next.relapseMs],[4500,5500,null]);
  assert.equal(next.throughMs,5000);
  r.samples[9].presentation.outputLeadMs=-90;
  const two=outputRecovery(r,controls());
  assert.equal(two.throughMs,4500);
  assert.deepEqual([two.confirmedMs,two.gapAfterMs,two.relapseMs],[4500,5500,5000]);
});

test('little data or a stalled track cannot prove recovery',()=>{
  assert.equal(outputRecovery(attempt('r',8),controls()).state,'unverified');
  for(const mutate of [
    q=>q.audio-=5e6,q=>q.video-=5e6,q=>q.frames-=12,
    q=>q.presentation.estimated-=12,q=>q.presentation.windowEstimated=7,
    q=>q.presentation.generation++,q=>q.presentation.queueLimit++,
    q=>q.presentation.delayMs=95,q=>q.presentation=null]){
    const r=attempt('r',12);
    mutate(r.samples[5]);
    assert.equal(outputRecovery(r,controls()).state,'unverified');
  }
  const gap=attempt('r',12);
  gap.samples.splice(5,2);
  assert.equal(outputRecovery(gap,controls()).state,'unverified');
  const late=attempt('r',21);
  for(const q of late.samples.slice(7))q.presentation.estimated-=12;
  assert.equal(outputRecovery(late,controls()).entryMs,4500);
});

test('no recycled or mixed controls and no implicit tolerance',()=>{
  for(const mutate of [
    r=>r.healthy=false,r=>r.trial='seek',r=>r.trial='second',
    r=>r.profile='other',r=>r.samples[8].presentation.queueLimit=3,
    r=>r.samples[8].presentation.delayMs=0,r=>r.samples[8].presentation.engineMs=0]){
    const ref=controls();
    mutate(ref[0]);
    assert.equal(outputRecovery(attempt(),ref).state,'unverified');
  }
  const r=attempt();
  for(const s of r.samples)s.presentation.outputLeadMs=-98.875;
  const m=outputRecovery(r,controls());
  assert.equal(m.state,'unverified');
  assert.equal(m.closestExcessMs,.125);
  r.eventMs=undefined;
  assert.equal(outputRecovery(r,controls()).reason,'missing-event');
});
