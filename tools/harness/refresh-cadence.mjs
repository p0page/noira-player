// The producer writes one row per submission. Feedback in a row normally
// belongs to an earlier submission. Never shift it by a fixed frame count.
import {readFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
import {parseArgs} from 'node:util';

const keys=('dec sub ret audio pts manual engineUs submittedId displayedId presentRefresh syncRefresh syncQpc '+
  'disjoint observedAt drops preroll hdr queue segment locked dueQpc periodQpc validCount fpsE6 '+
  'audioAfter waitTotalUs waitCount renderUs matched').split(' ');

export function readFrameTrace(text) {
  const lines=text.trim().split(/\r?\n/);
  const header=/^h (\d+) (\d+) (\d+)$/.exec(lines.shift());
  if(!header || !(+header[1]>0) || !header.slice(1).every(x=>Number.isSafeInteger(+x)) ||
     lines.pop()!=='done '+header[3] || lines.length!==+header[3] || !lines.length)
    throw Error('Invalid or incomplete presentation trace');
  const frames=lines.map(line=>{
    const [tag,...tokens]=line.split(' ');
    if(tag!=='f'||tokens.length!==keys.length||!tokens.every(t=>/^-?\d+$/.test(t)&&Number.isSafeInteger(+t)))
      throw Error('Invalid presentation row');
    const f=Object.fromEntries(keys.map((key,i)=>[key,+tokens[i]]));
    if(![f.matched,f.disjoint,f.hdr,f.locked].every(n=>n===0||n===1)||
       f.dec<=0||f.sub<f.dec||f.ret<f.sub||f.observedAt<f.ret||f.pts<0||f.audio< -1||
       f.segment<0||f.submittedId<0||f.displayedId<0||f.queue<0||f.queue>16||f.fpsE6<0||f.drops<f.preroll||f.preroll<0||Math.abs(f.manual)>2500000)
      throw Error('Inconsistent presentation row');
    return f;
  });
  return {frequency:+header[1],frames};
}

// Recheck the native match against the original submission, including the
// observation timestamp. Reset the pairing cache on a discontinuity but keep
// the submitted rows so a missing display doesn't improve the denominator.
export function matchDisplays({frequency,frames}) {
  const pending=new Map();
  let previous,last,epoch=0;
  const rows=[];
  for(const frame of frames) {
    const {segment,submittedId:id,displayedId:shown,disjoint,syncQpc:at,presentRefresh:refresh}=frame;
    if(disjoint || !previous || segment!==previous.segment || frame.manual!==previous.manual ||
       frame.queue!==previous.queue || frame.hdr!==previous.hdr ||
       (previous.submittedId&&id!==previous.submittedId+1) ||
       (last&&frame.observedAt-last.observedAt>frequency/4) ||
       frame.ret<=previous.ret || frame.ret-previous.ret>frequency/4) {
      ++epoch;
      pending.clear();
      last=undefined;
    }
    previous=frame;
    const row={...frame,epoch};
    rows.push(row);
    if(id<=0) continue;
    pending.set(id,row);
    pending.delete(id-32);
    const owner=pending.get(shown);
    if(!frame.matched||disjoint||!owner||refresh<=0||refresh!==frame.syncRefresh||
       at<owner.sub||at>frame.observedAt||at-owner.dec>frequency/3||
       (last && (shown<=last.displayedId||at<=last.syncQpc))) continue;
    last=frame;
    owner.display={at,refresh,frequency};
    owner.decisionMs=(at-owner.dec)*1000/frequency;
    owner.returnMs=(at-owner.ret)*1000/frequency;
    if(owner.audio>=0 && owner.engineUs>0 && owner.engineUs<=150000) {
      owner.outputLeadMs=(owner.audio-owner.pts)/10000+owner.decisionMs-owner.engineUs/1000;
      owner.residualMs=owner.outputLeadMs+owner.manual/10000;
    }
  }
  return rows;
}

const fps=24000/1001;
const rate=60000/1001;

export const isCadence32Mode=(frameRate,refreshHz)=>
  Number.isFinite(frameRate)&&Math.abs(frameRate-fps)<=.002&&
  Number.isFinite(refreshHz)&&Math.abs(refreshHz-rate)<=.01;

// The mode string may be rounded to 59.940. After admitting the mode
// use the exact rational used by PresentationCadence at the half-scan boundary.
const agrees=(a,b,count)=>a.frequency===b.frequency&&count>0&&
  Math.abs((b.at-a.at)*rate/a.frequency-count)<0.5;
const sameProfile=(a,b)=>a.segment===b.segment&&a.manual===b.manual&&a.hdr===b.hdr&&a.queue===b.queue;
const adjacentPts=(a,b)=>Math.abs(b.pts-a.pts-1e7/fps)<=11000;
const supports32=(rows,hz)=>isCadence32Mode(fps,hz)&&rows.every(f=>isCadence32Mode(f.fpsE6/1e6,hz));

// Hold times are intervals between actual displays, not render cost or
// Present-return intervals. Keep a PTS break (e.g. a discarded frame on
// seek) visible in the full distribution and count it separately as well.
export function displayIntervals32(rows,hz) {
  if(!supports32(rows,hz)) return {state:'unsupported'};
  let possible=0,conflicts=0,overThree=0,overThreeAtBreak=0,underTwo=0;
  const intervals=[];
  for(let i=1;i<rows.length;i++) {
    const a=rows[i-1],b=rows[i];
    if(!sameProfile(a,b)) continue;
    ++possible;
    if(!a.display||!b.display||a.epoch!==b.epoch||b.submittedId!==a.submittedId+1||
        b.display.at<=a.display.at) continue;
    const count=b.display.refresh-a.display.refresh;
    if(!agrees(a.display,b.display,count)) { ++conflicts; continue; }
    intervals.push(1000*(b.display.at-a.display.at)/a.display.frequency);
    if(count<2) ++underTwo;
    if(count>3) {
      ++overThree;
      if(!adjacentPts(a,b)) ++overThreeAtBreak;
    }
  }
  const checked=intervals.length,missing=possible-checked;
  intervals.sort((a,b)=>a-b);
  return {state:!checked?'unavailable':missing?'partial':'complete',possible,checked,missing,conflicts,
    underTwo,overThree,overThreeAtBreak,p99:checked?intervals[Math.ceil(.99*checked)-1]:null,
    max:checked?intervals.at(-1):null};
}

// Only for measured 59.94 Hz with a 23.976 fps CFR source. In particular,
// 60.000 Hz needs occasional phase corrections even with perfect scheduling.
export function cadence32(rows,refreshHz) {
  if(!supports32(rows,refreshHz)) return {state:'unsupported'};
  let possible=0,checked=0,irregular=0,breaks=0,conflicts=0;
  // Some Xbox observations advance the refresh counter one tick less
  // than their timestamps. Do not invent an interval from either signal.
  const consecutive=(a,b)=>sameProfile(a,b)&&adjacentPts(a,b);
  let length=0, previous;
  for(const [i,c] of rows.entries()) {
    if(previous && !consecutive(previous,c)) { ++breaks; length=0; }
    previous=c;
    if(++length<3) continue;
    ++possible;
    const a=rows[i-2],b=rows[i-1];
    if(!a.display||!b.display||!c.display||b.epoch!==a.epoch||b.epoch!==c.epoch||
       b.submittedId!==a.submittedId+1||c.submittedId!==b.submittedId+1||
       b.display.at<=a.display.at||c.display.at<=b.display.at) continue;
    const x=b.display.refresh-a.display.refresh,y=c.display.refresh-b.display.refresh;
    if(!agrees(a.display,b.display,x)||!agrees(b.display,c.display,y)) {
      ++conflicts;
      continue;
    }
    ++checked;
    if(!((x===2&&y===3)||(x===3&&y===2))) ++irregular;
  }
  const missing=possible-checked;
  return {state:!checked?'unavailable':missing?'partial':'complete',possible,checked,missing,conflicts,irregular,breaks,
    rate:checked?irregular/checked:null,lower:possible?irregular/possible:null,
    upper:possible?(irregular+missing)/possible:null};
}

// Accept only the numeric, opt-in frame trace. Never substitute the software
// pacing rate for the display mode or pool different opens into a single run.
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href) {
  const {values,positionals}=parseArgs({options:{hz:{type:'string'}},allowPositionals:true});
  const hz=Number(values.hz);
  if(!positionals.length||!Number.isFinite(hz)||hz<=0)
    throw Error('Expected --hz <measured display rate> and one or more frame traces');
  for(const [i,path] of positionals.entries()) {
    const rows=matchDisplays(readFrameTrace(readFileSync(path,'utf8')));
    const summary=cadence32(rows,hz);
    console.log(JSON.stringify({run:i+1,submissions:rows.length,
      displayed:rows.filter(f=>f.display).length,estimated:rows.filter(f=>f.outputLeadMs!==undefined).length,
      ...summary,intervals:displayIntervals32(rows,hz)}));
    if(!summary.checked) process.exitCode=2;
  }
}
