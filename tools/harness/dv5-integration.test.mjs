import {test} from 'node:test';
import assert from 'node:assert/strict';
import {checkDv5,checkOutput,checkConsole} from '../experiments/dv5/integration-evidence.mjs';

const rgb='RGB_FULL_G2084_NONE_P2020';
const display='1 display status=On available=True active=True tenBit=True format=R10G10B10A2_UNORM '+
  'swap='+rgb+' input='+rgb+' output='+rgb+' validated=';
const processor=display+'True', shader=display+'False', marker='1 rgb-shader-scale';
const hw='1 quality 416000 0 0 1 0 41.6 41.6 0 0 Playing';

test('DV5 HDR output requires hardware decode and a proven RGB scaling path',()=>{
  assert.equal(checkOutput([hw,processor,processor],2),'video-processor');
  assert.equal(checkOutput([hw,shader,marker,shader,marker],2),'rgb-shader-scale');
  for (const rows of [
    [hw,shader,shader], [hw,shader,marker,shader], [hw,processor,processor,marker],
    [hw,processor], [hw,processor,processor.replace('active=True','active=False')],
    [hw,processor,processor.replace(rgb,'RGB_FULL_G22_NONE_P709')],
    [hw.replace('1 0 41.6','0 1 41.6'),processor,processor]
  ]) assert.throws(()=>checkOutput(rows,2));
});

test('only explicit rejection of a pure Profile 5 source passes the disabled control',()=>{
  const stages=['cold-start','lab-authenticated','session-loaded','search','card-click','play-click','bridge','navigated'];
  const stream='9 stream hevc 3840x1920 23.976 range=DolbyVisionUnsupported dv=True profile=5 compatibility=0 hdr10base=False';
  const lines=[...stages.map((s,i)=>i+' '+s),stream,'10 open-failed Failed'];
  const run=(rows,disabled=true)=>checkDv5({category:'dv',lines:rows,observation:{data:[]}},disabled);
  assert.equal(run(lines),'unsupported');
  assert.throws(()=>checkConsole(lines,true));
  const xbox=[...lines.slice(0,3),'2 console-search-input',...lines.slice(3)];
  assert.equal(checkConsole(xbox,true).path,'unsupported');
  assert.throws(()=>checkConsole(xbox));
  assert.throws(()=>run(lines,false));
  for(const row of [hw,processor,'9 system-suspending',stream.replace('profile=5','profile=8'),
    stream.replace('Unsupported','Profile5'),'9 open-failed Unknown'])
    assert.throws(()=>run([...lines.slice(0,-2),row,lines.at(-1)]));
  assert.throws(()=>run(lines.filter(l=>!l.endsWith(' lab-authenticated'))));
});
