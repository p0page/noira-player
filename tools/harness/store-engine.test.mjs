import { test } from 'node:test';
import assert from 'node:assert/strict';
import { gate } from './policy.mjs';

const build='A'.repeat(64);
function sample(hdr) {
  const frame=(phase,position,rendered)=>({
    phase,position,rendered,decoded:rendered+1,audio:rendered*2,video:position,audioClock:position,
    width:640,height:360,codec:hdr?'hevc':'h264',range:hdr?'HDR10':'SDR',transfer:hdr?'smpte2084':''
  });
  return {clip:(hdr?'B':'C').repeat(64),rows:[
    {phase:'missing',state:5},frame('play',10000000,30),frame('paused',10100000,31),
    frame('held',10100000,31),frame('resume',17000000,51),
    {...frame('seek',54000000,30),first:43666667,recoveryMs:10},{phase:'stop',state:0}
  ]};
}
test('unpacked engine requires both actual presentation traces, pause, recovery and seek',()=>{
  const good={case:'store-engine',build,run:'r',status:'pass',environment:'unpacked-winrt',
    evidence:true,msix:build,engine:build,metadata:build,probe:build,sdr:sample(false),hdr:sample(true)};
  const check=row=>gate({cases:[row.case]},[row],build,'r').status;
  assert.equal(check(good),'pass');
  for(const mutate of [
    r=>r.msix='D'.repeat(64),r=>r.environment='fixture',r=>delete r.metadata,r=>delete r.hdr,
    r=>r.hdr.rows[1].range='SDR',r=>r.hdr.rows[1].rendered=0,r=>r.hdr.rows[1].audio=0,
    r=>r.sdr.rows[0].state=3,r=>r.sdr.rows[3].position+=10000,r=>r.sdr.rows[3].rendered++,
    r=>r.sdr.rows[4].rendered=31,r=>r.hdr.rows[5].first=0,r=>r.hdr.rows[5].video=10000000,
    r=>r.sdr.rows.pop()
  ]) {
    const row=structuredClone(good);
    mutate(row);
    assert.equal(check(row),'unverified',String(mutate));
  }
});
