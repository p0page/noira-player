import {test} from 'node:test';
import assert from 'node:assert/strict';
import {locateTrace,traceCoverage} from './trace-recovery.mjs';

// One hundred frames before a feedback reset, followed by a complete
// recovery window. The media graph itself was never replaced.
function data(){
  const rows=Array.from({length:222},(_,i)=>({
    pts:i*417000,segment:3,audio:i*417000,drops:0,preroll:0,
    epoch:3,submittedId:i+1,queue:1,manual:0,hdr:1,fpsE6:23976023,
    display:{at:1001*(1+Math.floor(i*2.5)-(i>=180?1:0)),frequency:60000,
      refresh:1+Math.floor(i*2.5)-(i>=180?1:0)}
  }));
  const samples=Array.from({length:10},(_,i)=>{
    const n=10+i*12;
    return {t:1000+500*i,video:rows[n+99].pts,frames:n+100,presentation:{generation:4,submitted:n}};
  });
  const result={state:'measured',entryMs:500,confirmedMs:4500,points:9,throughMs:5000};
  return {rows,samples,result};
}
function score({rows,samples,result}){
  return traceCoverage(result,samples,500,rows,60000,60000/1001);
}

test('find recovery frames after a reset without using the submitted count as an absolute index',()=>{
  const {rows,samples}=data();
  const located=locateTrace(samples,rows);
  assert.deepEqual([located.first,located.last],[109,217]);
  for(const change of [p=>p.frames++,p=>p.presentation.generation++,p=>p.presentation.submitted--,p=>p.video++]){
    const altered=structuredClone(samples);
    change(altered[2]);
    assert.equal(locateTrace(altered,rows).state,'unverified');
  }
  assert.equal(locateTrace(samples,[...rows,rows[109]]).reason,'ambiguous-pts');
});

test('a four-second sample window can be shorter on screen',()=>{
  const d=data();
  const m=score(d);
  assert.deepEqual([m.spanMs,m.elapsedMs,m.complete4s],[3987.3167,4500,false]);
  assert.deepEqual([m.plusOne.spanMs,m.plusOne.elapsedMs,m.plusOne.complete4s],[4487.8167,5000,true]);
  d.result.throughMs=4500;
  assert.equal(score(d).plusOne,undefined);
});

test('missing frames, epoch changes and incomplete motion stay visible',()=>{
  for(const change of [
    d=>d.rows[115].display=null,d=>d.rows[115].segment++,d=>d.rows[115].audio=0,
    d=>d.rows[115].display.refresh++,d=>d.rows[115].epoch++,d=>d.rows[115].drops++,d=>d.rows[115].display.at=0,d=>d.samples.splice(1,1)
  ]){
    const d=data();
    change(d);
    const m=score(d);
    assert.ok(!m.complete4s&&!m.plusOne?.complete4s);
  }
  const d=data();
  d.rows.forEach(f=>f.display=null);
  assert.equal(score(d).reason,'missing-display-pair');
});
