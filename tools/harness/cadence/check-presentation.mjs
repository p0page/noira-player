// Replay a completed Xbox study through PresentationTiming, then compare
// directly with the independent offline matcher and three-frame evaluator.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {spawnSync} from 'node:child_process';
import {schedule,clockSchedule,readTrialTrace} from './xbox-selection.mjs';
import {cadence32,matchDisplays,displayIntervals32} from '../refresh-cadence.mjs';
import {parseCadence} from '../presentation-timing.mjs';
import {displayEvidence} from '../display-evidence.mjs';

const [, ,helper,directory]=process.argv;
const plan=process.argv.includes('--clock')?clockSchedule():schedule();
const data=[];
const input=[];
for (const {name,arm} of plan) {
  const trace=readTrialTrace(readFileSync(join(directory,name+'.txt'),'utf8'),arm);
  const rows=matchDisplays(trace);
  data.push({rows,frequency:trace.frequency});
  input.push([trace.frequency,rows.length].join(' '));
  for(const [i,f] of rows.entries()){
    input.push([Number(i>0&&rows[i-1].segment!==f.segment),f.dec,f.sub,f.ret,f.audio,f.pts,f.manual,
      f.engineUs/1000,f.submittedId,f.displayedId,f.presentRefresh,f.syncRefresh,f.syncQpc,f.disjoint,f.observedAt].join(' '));
  }
}
const result=spawnSync(helper,[],{input:input.join('\n')+'\n',encoding:'utf8',maxBuffer:64*1024*1024});
assert.equal(result.status,0,result.error??result.stderr);
const lines=result.stdout.trim().split(/\r?\n/);
let line=0;
const sums={runs:plan.length,submissions:0,matches:0,checked:0,irregular:0,conflicts:0,estimates:0,
  measuredWindows:0,shiftWindows:0,pairs:0,overThree:0};
for(const {rows,frequency} of data) {
  const all=cadence32(rows,60000/1001);
  const epochs=[];
  const phases=new Map();
  let snap,leads=[];
  for(const [i,f] of rows.entries()){
    const values=lines[line++].split(' ');
    assert.equal(values.length,20);
    const [generation,submitted,matched,estimated,windowMatched,windowEstimated,engineMs,outputLeadMs]=values.map(Number);
    const cadence=parseCadence([...values.slice(0,2),...values.slice(8)]);
    assert.ok(cadence);
    if(generation!==snap?.generation){
      epochs.push({rows:[]});
      leads=[];
      snap=undefined;
    }
    assert.equal(matched,(snap?.matched??0)+f.matched);
    snap={generation,submitted,matched,estimated,windowMatched,windowEstimated,engineMs,outputLeadMs,
      cadence,delayMs:f.manual/10000,queueLimit:f.queue};
    const epoch=epochs.at(-1);
    epoch.rows.push(f);
    epoch.snap=snap;
    if(f.matched) {
      const displayed=rows[i-(f.submittedId-f.displayedId)];
      assert.equal(displayed.display.at,f.syncQpc);
      leads.push(displayed.outputLeadMs);
      if(leads.length>32) leads.shift();
      ++sums.matches;
    }
    if(windowEstimated){
      const sorted=leads.filter(Number.isFinite).sort((a,b)=>a-b);
      assert.equal(windowEstimated,sorted.length);
      const median=(sorted[Math.floor((sorted.length-1)/2)]+sorted[Math.floor(sorted.length/2)])/2;
      assert.ok(Math.abs(median-outputLeadMs)<0.001);
      ++sums.estimates;
    }
    const phase=phases.get(f.segment)??[];
    const t=Math.floor(f.observedAt*1000/frequency);
    if(!phase.length||t-phase.at(-1).t>=500) phase.push({t,presentation:snap});
    phases.set(f.segment,phase);
  }
  for(const samples of phases.values()) {
    const reading=displayEvidence(samples,{surface:'xbox',rate:24000/1001,modeHz:60000/1001});
    if(reading.sync.state==='measured') ++sums.measuredWindows;
    if(reading.sync.shiftMs!==null&&Number.isFinite(reading.sync.shiftMs)) ++sums.shiftWindows;
  }
  for(const {rows:part,snap:s} of epochs){
    const expected=cadence32(part,60000/1001);
    for(const key of ['possible','checked','irregular','conflicts','breaks'])
      assert.equal(s.cadence[key],expected[key],key);
    const pairs=displayIntervals32(part,60000/1001);
    const c=s.cadence;
    assert.equal(c.singleRefresh+c.twoRefresh+c.threeRefresh+c.overThree,pairs.checked);
    assert.equal(c.pairConflicts,pairs.conflicts);
    assert.equal(c.singleRefresh,pairs.underTwo);
    assert.equal(c.overThree,pairs.overThree);
    assert.equal(c.pairsSettled,Math.max(0,part.findLastIndex(f=>f.display)));
    sums.pairs+=pairs.checked;
    sums.overThree+=pairs.overThree;
  }
  for(const key of ['checked','irregular','conflicts']){
    assert.equal(epochs.reduce((n,e)=>n+e.snap.cadence[key],0),all[key]);
    sums[key]+=all[key];
  }
  sums.submissions+=rows.length;
}
assert.equal(lines.length,line);
assert.ok(sums.measuredWindows>0&&sums.shiftWindows>0);
console.log(JSON.stringify(sums));
