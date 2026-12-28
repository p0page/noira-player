import {test} from 'node:test';
import assert from 'node:assert/strict';
import {aggregate, clockSchedule, compareBlocks, counterTotals, outputShift, readTrialTrace, schedule} from './xbox-selection.mjs';

test('output shift separates drift from fixed latency and rejects incomplete playback', () => {
  const rows = Array.from({length:120},(_,i)=>({pts:i*1e6,segment:1,manual:0,epoch:2,
    display:{at:i*100,frequency:1000},outputLeadMs:-60}));
  assert.equal(outputShift(rows,0,12e7),0);
  for (const row of rows.slice(60)) row.outputLeadMs += 125;
  assert.equal(outputShift(rows,0,12e7),125);
  assert.equal(outputShift(rows,0,7e7),null);
  assert.equal(outputShift(rows.slice(4),0,12e7),null);
  assert.equal(outputShift(rows.filter((_,i)=>i<50||i>65),0,12e7),null);
  rows[65].manual = 100000;
  assert.equal(outputShift(rows,0,12e7),null);
  rows[65].manual = 0;
  rows[65].epoch++;
  assert.equal(outputShift(rows,0,12e7),null);
});

test('paired Xbox schedules balance order and separate clock sensitivity', () => {
  for (const [trial, count, arms] of [[schedule(),112,'ABCD'],[clockSchedule(),32,'BCEF']]) {
    assert.equal(trial.length,count);
    assert.equal(new Set(trial.map(x=>x.name)).size,count);
    for (let start = 0; start < count; start += 4) {
      const block = trial.slice(start,start+4);
      assert.equal(block.map(r=>r.arm).sort().join(''),arms);
      assert.ok(block.every(r=>r.block === start/4 && r.mode === block[0].mode && r.type === block[0].type));
    }
    for (const arm of arms) {
      const cases = trial.filter(r=>r.arm === arm);
      assert.equal(cases.filter(r=>r.mode === 'PQ').length,count/8);
      for (let slot = 0; slot < 4; ++slot) assert.equal(cases.filter(r=>r.seq%4 === slot).length,count/16);
    }
  }
});

test('seek resets counters, resume preserves them and preroll never counts as a drop', () => {
  const f = (segment,drops,preroll) => ({segment,drops,preroll,starvation:0,videoEmpty:0});
  const frames = [f(3,1,0),f(4,20,18),f(5,21,18)];
  const phases = frames.map(r=>[{...r,videoEmpty:1}]);
  assert.deepEqual(counterTotals([3,4,5],frames,phases),{drops:4,preroll:18,starvation:0,videoEmpty:2});
  assert.equal(counterTotals([3],frames.slice(0,1),[phases[0]]).drops,1);
});

test('a selector trace must have valid tags attached to the correct scheduler', () => {
  const trace = tail => [
    'h 1000000 5000 1',
    'f 5100 5200 5300 100000 120000 0 40000 1 0 0 0 0 0 5310 0 0 1 1 3 0 0 0 0 23976023 100000 0 0 100 0 ' + tail,
    'done 1'
  ].join('\n');
  const text = trace('1 1 110000 0 2');
  assert.equal(readTrialTrace(text,'C').frames[0].target,110000);
  assert.throws(()=>readTrialTrace(text,'A'));
  assert.throws(()=>readTrialTrace(trace('1 1 122000 0 2'),'D'));
  assert.throws(()=>readTrialTrace(trace('1 0 110000 0 2'),'E'));
  assert.throws(()=>readTrialTrace(trace('0 0 0 0'),'B'));
  assert.throws(()=>readTrialTrace(trace('0 0 0 0 0').replace('done 1','done 2'),'A'));
});

const block = (id,checked,bad,missing) => [...'ABCD'].map((arm,i) =>
  ({block:id,type:'light',mode:'PQ',arm,checked,irregular:bad[i],missing,possible:checked+missing,
    frames:checked+missing+2,waits:checked,lead:-40+i,p99:50+i,cpuMsPerSec:null}));

test('window counts are pooled, run medians are paired and missing feedback is bounded', () => {
  const rows = [...block(0,100,[20,5,10,2],20),...block(1,10,[5,2,1,0],0)];
  const [a,b] = aggregate(rows);
  assert.equal(a.rate,22.7273);
  assert.equal(b.rate,6.3636);
  assert.equal(b.upper,20.7692);
  assert.equal(b.cpuMsPerSec,null);
  const paired = compareBlocks(rows,'A','B');
  assert.equal(paired.better,2);
  assert.equal(paired.separated,1);
  assert.equal(paired.lead,1);
  assert.equal(paired.rate,-22.5);
  assert.equal(paired.p99,1);
  assert.equal(paired.cpuMsPerSec,null);
});

test('refuse incomplete, duplicate or mismatched comparisons', () => {
  const rows = block(0,10,[3,1,2,2],1);
  assert.throws(()=>compareBlocks(rows.slice(1),'A','B'));
  assert.throws(()=>compareBlocks([...rows,rows[0]],'A','B'));
  assert.throws(()=>compareBlocks(rows,'A','B','clock'));
  assert.throws(()=>compareBlocks(rows,'A','A'));
  assert.throws(()=>aggregate(rows,'clock'));
  assert.throws(()=>aggregate([...rows,rows[0]]));
  assert.throws(()=>aggregate([{...rows[0],missing:2},...rows.slice(1)]));
  assert.throws(()=>compareBlocks([{...rows[0],mode:'SDR'},...rows.slice(1)],'A','B'));
});
