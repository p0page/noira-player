import {clockWindowEvidence} from '../remote-evidence.mjs';
import {presentationAt, summarizePresentation, validMode} from '../presentation-timing.mjs';
import {displayEvidence} from '../display-evidence.mjs';

// Only after readAssistedDiagnostics has validated one complete launch.
// A stop receipt can arrive before or after a shell return. Keep both in
// their original order, without inferring an exit or a crash from silence.
export function playbackTransitions(lines) {
  const start=Number(lines[0].split(' ')[0]);
  const stages=new Set(['open','version-switch','version-restore','route-commit','route-rollback','stop-continued',
    'playback-ended','playback-failed',
    'retry-begin','retry-open','view-unloading','engine-stop-begin','engine-stop-end','teardown-failed','return-pending',
    'returned','stop-report','webview-failed','app-unhandled','open-failed']);
  const transitions=[];
  for(const line of lines) {
    const [time,,,,open,event,value]=line.split(' ');
    if(!stages.has(event)) continue;
    const row={elapsedMs:+time-start,open:+open,event};
    if(event==='stop-continued'&&/^\d+$/.test(value)&&Number.isSafeInteger(+value)) row.nextOpen=+value;
    if(event==='stop-report'&&['accepted','failed'].includes(value)) row.outcome=value;
    if(event==='playback-failed'&&['timeout','read','other'].includes(value)) row.category=value;
    if(event==='app-unhandled'&&/^[0-9A-F]{8}$/.test(value)) row.hresult=value;
    transitions.push(row);
  }
  return transitions.slice(-32);
}

// Call only after readAssistedDiagnostics has checked this launch. This is a
// signed snapshot of the audio clock minus the latest submitted video PTS.
// It is not the render-decision drift or a measurement at the speaker/panel.
export function syncWindows(lines) {
  const windows=[];
  let active, phase, sample, offset, rate, modeRefreshHz, clocks=[];
  function finish() {
    if(clocks.length) {
      const leads=clocks.map(c=>c.audio-c.video).sort((a,b)=>a-b);
      const n=leads.length;
      const median=(leads[Math.floor((n-1)/2)]+leads[Math.floor(n/2)])/2;
      const ms=ticks=>Math.round(ticks/1000)/10;
      const window={phase,samples:n,spanMs:clocks.at(-1).t-clocks[0].t,
        minMs:ms(leads[0]),medianMs:ms(median),maxMs:ms(leads.at(-1))};
      // Keep the original signed snapshots (and regression criteria) intact.
      // Compute each residual before taking medians, including a live ramp.
      if(clocks.some(c=>c.delay)) {
        const middle=values=>{
          values.sort((a,b)=>a-b);
          return ms((values[Math.floor((n-1)/2)]+values[Math.floor(n/2)])/2);
        };
        window.appliedDelayMs=middle(clocks.map(c=>c.delay));
        window.residualMs=middle(clocks.map(c=>c.audio-c.video+c.delay));
        window.adjustedClock=clockWindowEvidence(clocks,rate,{applied:true});
      }
      const {sustained,...clock}=clockWindowEvidence(clocks,rate);
      window.clock=clock;
      if(sustained) window.sustained=sustained;
      const presentation=summarizePresentation(clocks);
      if(presentation) window.presentation=presentation;
      window.displayEvidence=displayEvidence(clocks,{surface:'xbox',rate,modeHz:modeRefreshHz});
      if(modeRefreshHz) window.modeRefreshHz=modeRefreshHz;
      windows.push(window);
    }
    clocks=[];
    sample=undefined;
  }
  const ticks=value=>/^\d+$/.test(value)&&Number.isSafeInteger(+value);
  const events=lines.map(line=>{
    const [time,pid,nonce,seq,id,name,...args]=line.split(' ');
    return {t:+time,pid,nonce,seq:+seq,id,name,args};
  });
  for(const [i,{t:time,id,name:event,args:a}] of events.entries()) {
    const previous=sample;
    const applied=offset;
    sample=offset=undefined;
    if(event==='open') {
      finish();
      active=id;
      rate=modeRefreshHz=undefined;
      phase='open';
    } else if(event==='route-rollback'&&active!==undefined&&+id>+active) {
      // A route candidate has its own ID before it can become an open.
      // On rollback the restored source keeps the previous active ID.
      finish();
      if(phase) phase=event;
    } else if(id===active) {
      if(event==='output-mode'&&validMode(a[0])) {
        // A diagnostic-only mode change must never split the sustained-clock check.
        modeRefreshHz=modeRefreshHz===undefined||modeRefreshHz===+a[0]?+a[0]:null;
      } else if(event==='stream') {
        rate=Number(a[2]);
      } else if(['seek-start','paused','version-switch','retry-begin','retry-open',
          'returned','open-failed','playback-failed','playback-ended','view-unloading'].includes(event)) {
        finish();
        phase=undefined;
        if(event==='returned'||event==='open-failed') active=undefined;
      } else if(['seek-complete','resume','audio-switch','route-commit','route-rollback','version-restore'].includes(event)) {
        finish();
        // A restore event marks an attempt. Only subsequent playing samples
        // create a window and no samples from the failed attempt are reused.
        phase=event;
      } else if(phase && event==='av-offset' && /^-?\d+$/.test(a[0]) && Math.abs(+a[0])<=2500000) {
        offset={time,delay:+a[0]};
      } else if(phase && event==='metrics' && a.every(ticks) && a.every(x=>+x>0)) {
        sample={time,audio:+a[2],frames:+a[0],delay:applied?.time===time?applied.delay:0,
          presentation:presentationAt(events,i)};
      } else if(event==='quality' && previous?.time===time && a[9]==='Playing' && ticks(a[0])) {
        clocks.push({t:time,audio:previous.audio,video:+a[0],frames:previous.frames,delay:previous.delay,
          presentation:previous.presentation});
      }
    }
  }
  finish();
  return windows;
}
