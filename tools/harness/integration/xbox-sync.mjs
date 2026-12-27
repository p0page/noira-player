// Call only after readAssistedDiagnostics has checked this launch. This is a
// signed snapshot of the audio clock minus the latest submitted video PTS.
// It is not the render-decision drift or a measurement at the speaker/panel.
export function syncWindows(lines) {
  const windows=[];
  let active, phase, sample, leads=[], first, last;
  function finish() {
    if(leads.length) {
      leads.sort((a,b)=>a-b);
      const n=leads.length;
      const median=(leads[Math.floor((n-1)/2)]+leads[Math.floor(n/2)])/2;
      const ms=ticks=>Math.round(ticks/1000)/10;
      windows.push({phase,samples:n,spanMs:last-first,minMs:ms(leads[0]),medianMs:ms(median),
        maxMs:ms(leads.at(-1))});
    }
    leads=[];
    sample=undefined;
  }
  const ticks=value=>/^\d+$/.test(value)&&Number.isSafeInteger(+value);
  for(const line of lines) {
    const [time,,,,id,event,...a]=line.split(' ');
    const previous=sample;
    sample=undefined;
    if(event==='open') {
      finish();
      active=id;
      phase='open';
    } else if(id===active) {
      if(['seek-start','paused','returned','open-failed'].includes(event)) {
        finish();
        phase=undefined;
        if(event==='returned'||event==='open-failed') active=undefined;
      } else if(['seek-complete','resume','audio-switch','route-commit'].includes(event)) {
        finish();
        phase=event;
      } else if(phase && event==='metrics' && a.every(ticks) && a.every(x=>+x>0)) {
        sample={time,audio:+a[2]};
      } else if(event==='quality' && previous?.time===time && a[9]==='Playing' && ticks(a[0])) {
        if(!leads.length) first=+time;
        last=+time;
        leads.push(previous.audio-Number(a[0]));
      }
    }
  }
  finish();
  return windows;
}
