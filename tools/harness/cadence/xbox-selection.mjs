// Re-score the offline Xbox experiment. No connection or playback control.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {matchDisplays, readFrameTrace, cadence32, displayIntervals32} from '../refresh-cadence.mjs';
import {clockWindowEvidence} from '../remote-evidence.mjs';

const fps = 24000 / 1001;
const orders = ['ABDC', 'BCAD', 'CDBA', 'DACB'];
function armsFor(study) {
  assert.ok(['main','clock'].includes(study));
  return study === 'clock' ? [...'BCEF'] : [...'ABCD'];
}

// Each block opens the same source once with each scheduler. The positions
// and first-order carryover effects are balanced over the four permutations.
export function schedule() {
  const result = [];
  const ids = [0, 0];
  function block(mode, type, order) {
    const action = Number(type.endsWith('Action'));
    for (const arm of orders[order % 4]) {
      const code = String.fromCharCode(arm.charCodeAt(0) + 4 * action);
      const name = 'Xlab' + String(ids[action]++).padStart(2, '0') + code + mode;
      result.push({seq:result.length, block: Math.floor(result.length / 4), name, arm, type,
        mode:mode === 'H' ? 'PQ' : 'SDR', samples:type === 'long' ? 120 : 28});
    }
  }
  const cells = [['H','light'], ['S','heavy'], ['S','light'], ['H','heavy']];
  for (let round = 0; round < 4; round++) {
    for (let i = 0; i < 4; i++) {
      const index = (i + round) % 4;
      block(...cells[index], index + round);
    }
    for (const i of [0, 1]) {
      const [mode, load] = cells[(round % 2) * 2 + i];
      block(mode, load + 'Action', round + i);
    }
  }
  for (const [i, mode] of [...'HSHS'].entries()) block(mode, 'long', i);
  return result;
}

// A separate clock sensitivity run. Do not pool with the main study.
export function clockSchedule() {
  const result = [];
  const modes = 'HSSHSHHS';
  const loads = 'LHLHHLHL';
  for (let block = 0; block < 8; ++block) {
    const mode = modes[block];
    for (const arm of orders[block%4].replace('A','E').replace('D','F')) {
      const seq = result.length;
      result.push({seq, block, name:'Xlab' + String(seq).padStart(2,'0') + arm + mode, arm,
        type:loads[block] === 'L' ? 'light' : 'heavy',mode:mode === 'H' ? 'PQ' : 'SDR', samples:28});
    }
  }
  return result;
}

function quantile(values, fraction = .5) {
  const xs = values.filter(Number.isFinite).sort((a,b) => a - b);
  if (!xs.length) return null;
  if (fraction === .5) return (xs[(xs.length - 1) >> 1] + xs[xs.length >> 1]) / 2;
  return xs[Math.ceil(xs.length * fraction) - 1];
}
function round(x) {
  return typeof x === 'number' ? Number(x.toFixed(4)) : x;
}
function rounded(row) {
  return Object.fromEntries(Object.entries(row).map(([k,v]) => [k, round(v)]));
}
function sum(rows, key) {
  return rows.reduce((s,r) => s + r[key], 0);
}

export function readTrialTrace(data, arm) {
  assert.ok(/^[A-F]$/.test(arm));
  // Keep the shared parser strict. Only this producer writes the five
  // additional selector fields, and all scoring uses the common matcher.
  const extra = [];
  const base = data.trim().split(/\r?\n/).map(line => {
    if (!line.startsWith('f ')) return line;
    const cols = line.split(' ');
    const tags = cols.splice(-5);
    assert.ok(tags.every(x => /^-?\d+$/.test(x) && Number.isSafeInteger(+x)));
    const [selected, early, target, skips, peek] = tags.map(Number);
    assert.ok([0,1].includes(selected) && [0,1].includes(early) && early <= selected);
    assert.ok(skips >= 0 && peek >= 0 && (selected || target === 0));
    if (arm === 'A' || arm === 'B') assert.ok(tags.every(x => +x === 0));
    extra.push({selected, early, target, skips, peek});
    return cols.join(' ');
  });
  const trace = readFrameTrace(base.join('\n'));
  assert.equal(trace.frames.length, extra.length);
  for (const [i,f] of trace.frames.entries()) {
    Object.assign(f, extra[i]);
    if (arm !== 'B') assert.equal(f.locked, 0);
    assert.ok(!f.selected || f.audio >= 0);
    if (f.selected) {
      assert.equal(f.early, Number(f.pts > f.target));
      assert.ok(f.pts - f.target <= Math.ceil(1e7 / (60000 / 1001)));
    }
  }
  return trace;
}

const qFields = 't cost audio video manual frames drops starvation videoEmpty hw sw p95 p99 present50 present95 present99 preroll gap bytes'.split(' ');
function point(tokens) {
  assert.equal(tokens.length, qFields.length);
  assert.ok(tokens.every(x => x.length && Number.isFinite(+x)));
  const q = Object.fromEntries(tokens.map((x,i) => [qFields[i], +x]));
  assert.equal(q.manual, 0);
  assert.ok(q.hw > 0 && q.sw === 0 && q.drops >= q.preroll);
  return q;
}

// Only compare two disjoint four-second windows within one steady segment.
// A gap longer than the DXGI freshness budget or a new epoch invalidates
// the comparison. Missing samples never become zero milliseconds of drift.
export function outputShift(rows, from, to) {
  const span = 40_000_000;
  const samples = rows.filter(f=>f.pts>=from && f.pts<=to && Number.isFinite(f.outputLeadMs));
  if (to-from<2*span || samples.length<2 || samples[0].pts-from>2_500_000 ||
      to-samples.at(-1).pts>2_500_000) return null;
  for (const [i,f] of samples.entries()) {
    if (!i) continue;
    const prev = samples[i-1];
    if (prev.segment!==f.segment || prev.epoch!==f.epoch || prev.manual!==f.manual ||
        f.pts<=prev.pts || f.pts-prev.pts>2_500_000 || f.display.at<=prev.display.at ||
        f.display.frequency!==prev.display.frequency ||
        f.display.at-prev.display.at>f.display.frequency/4) return null;
  }
  const first = samples.filter(f=>f.pts<from+span).map(f=>f.outputLeadMs);
  const last = samples.filter(f=>f.pts>=to-span).map(f=>f.outputLeadMs);
  return quantile(last) - quantile(first);
}

function measure(rows, clocks, hz, frequency) {
  const gaps = [], present = [], offsets = [], intervals = new Map();
  for (const [i,f] of rows.entries()) {
    if (i && rows[i-1].segment === f.segment) gaps.push((f.ret - rows[i-1].ret) * 1000 / frequency);
    present.push((f.ret - f.sub) * 1000 / frequency);
    if (Number.isFinite(f.outputLeadMs)) offsets.push(f.outputLeadMs);
    if (f.display) {
      if (!intervals.has(f.segment)) intervals.set(f.segment, []);
      intervals.get(f.segment).push(f.display.at * 1000 / frequency - f.pts / 10000);
    }
  }
  const spread = xs => quantile(xs,.95) - quantile(xs,.05);
  const beforeDisplay = rows.filter(f=>f.audio>=0).map(f=>(f.audio-f.pts)/10000);
  const cadence = cadence32(rows,hz);
  const holds = displayIntervals32(rows,hz);
  assert.ok(holds.checked>0);
  assert.ok(cadence.checked > 0 && offsets.length > 0 && gaps.length > 0);
  const {possible, checked, irregular, missing, conflicts, breaks} = cadence;
  return rounded({possible, checked, irregular, missing, conflicts, breaks, frames:rows.length,
    matches:rows.filter(f=>f.display).length, estimates:offsets.length,
    locked:sum(rows,'locked'), selected:sum(rows,'selected'), early:sum(rows,'early'),
    skips:sum(rows,'skips'), peek:sum(rows,'peek'), waits:sum(rows,'waitCount'),
    decisionLead:quantile(beforeDisplay), decisionAbs95:quantile(beforeDisplay.map(Math.abs),.95),
    raw:quantile(clocks.map(q=>(q.audio-q.video)/10000)), lead:quantile(offsets),
    leadSpread:spread(offsets), absolute95:quantile(offsets.map(Math.abs),.95),
    ptsSpread:quantile([...intervals.values()].filter(xs=>xs.length>=10).map(spread)),
    decision:quantile(rows.map(f=>f.decisionMs)), engine:quantile(rows.filter(f=>f.engineUs>0).map(f=>f.engineUs/1000)),
    displayPairs:holds.checked, missingPairs:holds.missing, pairConflicts:holds.conflicts,
    display99:holds.p99, displayMax:holds.max, singleRefresh:holds.underTwo,
    overThree:holds.overThree, overThreeAtBreak:holds.overThreeAtBreak,
    p99:quantile(gaps,.99), maxGap:Math.max(...gaps), over60:gaps.filter(x=>x>60).length,
    present99:quantile(present,.99), work99:quantile(rows.map(f=>f.renderUs/1000),.99)});
}

// Seek resets graph counters. Pause starts a new presentation segment but
// keeps those counters. Never sum two snapshots from the same generation.
export function counterTotals(segments, frames, phases) {
  const byGeneration = segments.length === 1 ? [0] : [0,1,1];
  assert.equal(segments.length,byGeneration.length);
  const result = {drops:0, preroll:0, starvation:0, videoEmpty:0};
  for (const generation of new Set(byGeneration)) {
    const indexes = byGeneration.flatMap((g,i) => g===generation ? [i] : []);
    const rows = frames.filter(f=>indexes.some(i=>segments[i]===f.segment));
    const metrics = indexes.flatMap(i=>phases[i]);
    result.drops += Math.max(...[...rows,...metrics].map(f=>f.drops-f.preroll));
    result.preroll += Math.max(...[...rows,...metrics].map(f=>f.preroll));
    for (const key of ['starvation','videoEmpty']) result[key] += Math.max(...metrics.map(q=>q[key]));
  }
  return result;
}

// Measure the initial blocking call separately. One stall per seek is too
// infrequent to be reliably represented by whole-run P99.
function seekMetrics(rows, frequency) {
  const ms = qpc => 1000 * (qpc-rows[0].dec) / frequency;
  const at = f => ms(f.display.at);
  const valid = rows.filter(f=>Number.isFinite(f.outputLeadMs));
  const late = valid.filter(f=>at(f)>=1000).map(f=>f.outputLeadMs);
  const ref = quantile(late);
  const deviation = (start,stop) => {
    const part = valid.filter(f=>at(f)>=start && at(f)<stop);
    return ref == null || !part.length ? null : quantile(part.map(f=>Math.abs(f.outputLeadMs-ref)));
  };
  const early = rows.filter(f=>ms(f.dec)<500);
  return {seekPresent:Math.max(...early.map(f=>1000*(f.ret-f.sub)/frequency)),
    seekDrops:Math.max(...early.map(f=>f.drops-f.preroll)),
    seekFirstDeviation:deviation(0,500),seekNextDeviation:deviation(500,1000)};
}

function scoreRun(trial, lines, traceText) {
  const {name, mode, type, arm} = trial;
  const picture = mode === 'PQ';
  const action = type.endsWith('Action');
  const expect = (event, count=1) => {
    const matches = lines.filter(line => line[0] === event);
    assert.equal(matches.length,count,name + ' ' + event);
    return matches[0];
  };
  const checkMode = (status, hdr) => {
    assert.equal(status.length,5);
    const [w,h,rate,pq,depth] = status;
    assert.deepEqual([w,h,pq,depth], ['3840','2160',hdr ? 'True':'False',hdr ? '30':'24']);
    assert.ok(Math.abs(+rate - 60000/1001) < .01);
    return +rate;
  };
  checkMode(expect('opening').slice(2),false);
  const opened = expect('opened');
  const hz = checkMode(opened.slice(3),picture);
  assert.equal(checkMode(expect('end').slice(2),picture),hz);
  checkMode(expect('stopped').slice(2),false);
  const seek = expect('seek',Number(action));
  const resume = expect('resume',Number(action));
  assert.deepEqual(lines.filter(r=>r[0]!=='q').map(r=>r[0]),
    ['opening','opened',...(action ? ['seek','resume'] : []),'cpu','end','stopped']);
  for (const event of [opened,seek,resume].filter(Boolean)) assert.ok(/^\d+$/.test(event[2]));
  const phases = [[]];
  for (const [tag,,...args] of lines) {
    if (tag === 'seek' || tag === 'resume') phases.push([]);
    if (tag === 'q') phases.at(-1).push(point(args));
  }
  assert.deepEqual(phases.map(p=>p.length), action ? [10,9,9] : [trial.samples]);
  const all = phases.flat();
  const [wall, start, end] = expect('cpu').slice(2).map(Number);
  assert.ok(wall >= all.at(-1).t && Number.isSafeInteger(start) && Number.isSafeInteger(end));
  const trace = readTrialTrace(traceText,arm);
  const frames = matchDisplays(trace);
  const segments = [...new Set(frames.map(f=>f.segment))];
  assert.equal(segments.length,phases.length);
  assert.ok(frames.every((f,i) => f.hdr === +picture && f.queue === 1 && !f.manual &&
    (!i || f.dec > frames[i-1].dec && f.segment >= frames[i-1].segment)));
  assert.equal(frames.filter(f=>f.display).length,sum(frames,'matched'));
  const clocks = phases.map(p=>clockWindowEvidence(p,fps));
  const info = rounded({...trial, open:+opened[2], seek:action ? +seek[2] : null, resume:action ? +resume[2] : null,
    memory:Math.max(...all.map(q=>q.bytes))/1048576,
    cpuMsPerSec:start >= 0 && end > start ? (end-start)/10/wall : null,
    ...counterTotals(segments,frames,phases),
    ...(action ? seekMetrics(frames.filter(f=>f.segment===segments[1]),trace.frequency)
      : {seekPresent:null,seekDrops:0,seekFirstDeviation:null,seekNextDeviation:null}),
    clear:clocks.filter(c=>c.level==='clear').length, unknown:clocks.filter(c=>c.level==='unknown').length,
    warnings:clocks.filter(c=>['warning','severe'].includes(c.level)).length,
    peakRaw:Math.max(...all.map(q=>Math.abs(q.audio-q.video)/10000))});
  const measurePhase = (data,points) => measure(data,points,hz,trace.frequency);
  const full = measurePhase(frames,all);
  full.steadyShift = action ? null : round(outputShift(frames,2e7,type === 'long' ? 595e6 : 135e6));
  full.absoluteShift = full.steadyShift == null ? null : Math.abs(full.steadyShift);
  if (arm === 'B') assert.ok(full.locked > 0);
  if ('CDEF'.includes(arm)) assert.ok(full.selected > 0);
  const cuts = {};
  if (action) {
    for (const [i,key] of ['beforeSeek','afterSeek','resumed'].entries()) {
      cuts[key] = measurePhase(frames.filter(f=>f.segment === segments[i]),phases[i]);
    }
  } else {
    const stable = pts => pts >= 2e7 && pts <= (type === 'long' ? 595e6 : 135e6);
    cuts.startup = measurePhase(frames.filter(f=>f.pts<2e7),all.filter(q=>q.video<2e7));
    cuts.steady = measurePhase(frames.filter(f=>stable(f.pts)),all.filter(q=>stable(q.video)));
  }
  return {info, full, cuts};
}

export function score(directory, revision, partial=false, study='main') {
  assert.ok(['main','clock'].includes(study));
  assert.ok(/^\d+$/.test(String(revision)));
  const timeline = readFileSync(join(directory, 'Timed-' + revision + '.txt'),'utf8');
  const rows = timeline.trimEnd().split(/\r?\n/).map(s=>s.split(' '));
  const expected = study === 'clock' ? clockSchedule() : schedule();
  assert.equal(rows[0][0],'start');
  assert.equal(rows.filter(r=>r[0]==='start').length,1);
  assert.ok(rows[0][1]);
  assert.ok(!rows.some(r=>['failed','interrupted','no-descriptor'].includes(r[0])));
  const names = rows.filter(r=>r[0]==='stopped').map(r=>r[1]);
  if (!partial) {
    assert.deepEqual(rows.at(-1),['finished',rows[0][1]]);
    assert.equal(rows.filter(r=>r[0]==='finished').length,1);
    assert.equal(names.length,expected.length);
    assert.deepEqual(rows.filter(r=>r[0]==='opening').map(r=>r[1]),names);
    const sequence = rows.slice(1,-1).map(r=>r[1]);
    assert.deepEqual(sequence.filter((name,i)=>!i || name!==sequence[i-1]),names);
  }
  const plans = expected.slice(0,names.length);
  assert.deepEqual(names,plans.map(p=>p.name));
  return plans.map(plan => scoreRun(plan, rows.filter(r=>r[1]===plan.name),
    readFileSync(join(directory,plan.name + '.txt'),'utf8')));
}

const counts = ['possible','checked','irregular','missing','conflicts','breaks','frames','matches','estimates',
  'displayPairs','missingPairs','pairConflicts','singleRefresh','overThree','overThreeAtBreak',
  'selected','early','skips','locked','waits','over60','drops','seekDrops','preroll','starvation','videoEmpty','clear','unknown','warnings'];
const medians = ['raw','decisionLead','decisionAbs95','lead','leadSpread','absolute95','ptsSpread',
  'display99','displayMax',
  'steadyShift','absoluteShift','p99','maxGap','present99','work99',
  'engine','decision','open','seek','resume','cpuMsPerSec','memory',
  'seekPresent','seekFirstDeviation','seekNextDeviation'];

export function aggregate(runs, study='main') {
  const arms = armsFor(study);
  assert.ok(runs.every(r=>arms.includes(r.arm)));
  return arms.map(arm => {
    const rows = runs.filter(r=>r.arm===arm);
    assert.ok(rows.length && rows.length * arms.length === runs.length);
    assert.ok(rows.every(r=>r.checked>0 && r.missing>=0 && r.checked+r.missing===r.possible &&
      r.irregular>=0 && r.irregular<=r.checked));
    const count = Object.fromEntries(counts.filter(k=>k in rows[0]).map(k=>[k,sum(rows,k)]));
    const med = Object.fromEntries(medians.filter(k=>k in rows[0]).map(k=>[k,quantile(rows.map(r=>r[k]))]));
    return rounded({arm, n:rows.length, ...count, shiftRuns:rows.filter(r=>Number.isFinite(r.steadyShift)).length,
      rate:100*count.irregular/count.checked,
      lower:100*count.irregular/count.possible, upper:100*(count.irregular+count.missing)/count.possible,
      waitsPerFrame:count.waits/count.frames, ...med});
  });
}

export function compareBlocks(rows, reference, candidate, study='main') {
  const arms = armsFor(study);
  assert.ok(reference!==candidate && arms.includes(reference) && arms.includes(candidate));
  const blocks = new Map();
  for (const row of rows) {
    const block = blocks.get(row.block) ?? new Map();
    assert.ok(arms.includes(row.arm) && !block.has(row.arm));
    block.set(row.arm,row);
    blocks.set(row.block,block);
  }
  const changes = [];
  for (const block of blocks.values()) {
    assert.equal(block.size,4);
    const a = block.get(reference), b = block.get(candidate);
    assert.ok([...block.values()].every(r=>r.mode===a.mode && r.type===a.type && r.checked>0));
    const diff = {rate:100*(b.irregular/b.checked-a.irregular/a.checked),
      separated:(b.irregular+b.missing)/b.possible < a.irregular/a.possible};
    for (const field of medians) {
      if (Number.isFinite(a[field]) && Number.isFinite(b[field])) diff[field] = b[field]-a[field];
    }
    changes.push(diff);
  }
  assert.ok(changes.length > 0);
  const deltas = Object.fromEntries(['rate',...medians].map(key=>[key,quantile(changes.map(d=>d[key]))]));
  return rounded({reference,candidate,n:changes.length,better:changes.filter(d=>d.rate<0).length,
    separated:changes.filter(d=>d.separated).length,...deltas});
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const study = process.argv.includes('--clock') ? 'clock' : 'main';
  const runs = score(process.argv[2],process.argv[3],false,study);
  const selected=process.argv.find(a=>a.startsWith('--phase='))?.slice(8);
  const rows = selected ? runs.filter(r=>r.cuts[selected]&&Object.hasOwn(r.cuts,selected)).map(
    ({info:{name,arm,block,type,mode},cuts})=>({name,arm,block,type,mode,...cuts[selected]})) :
    runs.map(r=>({...r.info,...r.full}));
  assert.ok(rows.length,'Unknown phase or no trials for this phase');
  if (process.argv.includes('--csv')) {
    const keys = Object.keys(rows[0]);
    console.log(keys.join(','));
    for (const r of rows) console.log(keys.map(k=>r[k]).join(','));
  } else {
    const pairs = study === 'clock' ? [['B','C'],['B','E'],['C','E'],['E','F']]
      : [['A','B'],['A','C'],['B','C'],['B','D'],['D','C']];
    console.log(JSON.stringify({overall:aggregate(rows,study),
      comparisons:pairs.map(([a,b])=>compareBlocks(rows,a,b,study))},null,2));
  }
}
