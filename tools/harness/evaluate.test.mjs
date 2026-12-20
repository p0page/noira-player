import { test } from 'node:test';
import assert from 'node:assert/strict';
import { assessDiagnostic, assessOutput, assessHighlights } from './evaluate.mjs';

function capture(fault = '') {
  const data = [];
  for (let n=0;n<370;n++) {
    const t = Math.round(1e7+n*1e7/30);
    if (fault==='lost' && n>=120 && n<135) continue;
    const id = fault==='freeze' && n>=120 && n<135 ? 119 : n;
    data.push('v '+t+' '+(2048+2*(id^(id>>1))));
  }
  for (let i=0;i<1250;i++) {
    const t = 1e7+i*100000;
    const quiet = (i+(fault==='late'?80:0))%100<10 || (fault==='mute' && i>=500 && i<600);
    data.push('a '+t+' '+(quiet?0:1000)+' 480 0');
  }
  return {data};
}
test('normal 30fps and intentional silence are accepted',()=>{
  assert.equal(assessOutput(capture()).status,'pass');
});
test('controls need one visible jump, not just an internal seek receipt',()=>{
  const sample=capture();
  assert.ok(assessOutput(sample,true).issues.includes('seek-output'));
  for(let i=370;i<=530;i++){
    const id=i>=441?i+275:i;
    sample.data.push('v '+Math.round(1e7+i*1e7/30)+' '+(2048+2*(id^(id>>1))));
  }
  assert.equal(assessOutput(sample,true).status,'pass');
});
test('a single future frame followed by a reversal is not a clean run',()=>{
  const input=capture();
  input.data[213]=input.data[220].replace(/^v \d+/,input.data[213].match(/^v \d+/)[0]);
  assert.ok(assessOutput(input).issues.includes('marker-order'));
});
test('PQ highlights must be sustained, with a black reference',()=>{
  const reference=(white,black)=>({data:Array.from({length:310},(_,i)=>
    'p '+Math.round(1e7+i*1e7/30)+' '+white+' '+black)});
  assert.ok(assessHighlights(reference(12,0)).verified);
  assert.equal(assessHighlights(reference(1,0)).verified,false);
  assert.equal(assessHighlights(reference(10,2)).verified,false);
  assert.equal(assessHighlights({data:[]}).verified,false);
});
for (const [fault,issue] of [['freeze','frozen-marker'],['mute','audio-interruption'],['late','sync-offset']]) {
  test(fault+' classified independently of native counters',()=>{
    const result = assessOutput(capture(fault));
    assert.equal(result.status,'fail');
    assert.ok(result.issues.includes(issue));
  });
}
test('a capture gap is not proof of a frozen player',()=>{
  assert.equal(assessOutput(capture('lost')).status,'unverified');
  assert.equal(assessOutput({error:'offline'}).status,'unverified');
});
test('unreadable markers cannot be promoted to a freeze or a pass',()=>{
  const input=capture();
  input.data=input.data.map(line=>{
    const [type,t]=line.split(' ');
    return type==='v' && t>=5e7 && t<6e7 ? 'v '+t+' -1' : line;
  });
  assert.equal(assessOutput(input).status,'unverified');
});
test('navigation fault must be observed on the detail path, never accepted as playback',()=>{
  const input = {mode:'navigation',events:['catalog','details'],
    lines:['0 cold-start','1 web-ready','2 card-click','3 play-click','4 bridge',
      '5 navigation-failed InvalidOperationException 80131509']};
  assert.equal(assessDiagnostic(input).diagnostic,'pass');
  assert.equal(assessDiagnostic({...input,mode:'normal'}).diagnostic,'fail');
  assert.equal(assessDiagnostic({...input,lines:input.lines.slice(0,-1)}).diagnostic,'fail');
  assert.equal(assessDiagnostic({...input,events:[]}).diagnostic,'fail');
});
