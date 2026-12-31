import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,readdirSync} from 'node:fs';
import {select,fixtures,nativeScenarios} from '../policy.mjs';
import {performanceCases} from '../performance.mjs';

// Only the public review tables. Never read generated runs or private inputs.
const root=new URL('../../../',import.meta.url);
const text=path=>readFileSync(new URL(path,root),'utf8').replaceAll('\r','');
const json=path=>JSON.parse(text(path));
const files=(dir,suffix)=>readdirSync(new URL(dir,root))
  .filter(n=>n.endsWith(suffix)).map(n=>n.slice(0,-suffix.length));
const cases=text('docs/qa/playback-test-cases.md');
const signals=text('docs/qa/playback-test-signals.md');
const names=value=>[...value.matchAll(/\x60([^\x60]+)\x60/g)].map(m=>m[1]);
function table(doc,section) {
  const parts=doc.split('<!-- inventory '+section+' -->');
  assert.equal(parts.length,2,section);
  const body=parts[1].split('<!-- /inventory -->')[0];
  const rows=body.split('\n').filter(s=>s.startsWith('| ')).slice(2);
  assert.ok(rows.length,section);
  return rows.map(line=>{
    const fields=line.split('|').slice(1,-1).map(s=>s.trim());
    assert.equal(fields.length,doc===signals?4:3);
    assert.ok(fields.every(s=>s.length>0)&&names(fields[0]).length>0,line);
    return fields;
  });
}
function check(section,expected) {
  // Sorted arrays also reject duplicate assignments in grouped rows.
  assert.deepEqual(table(cases,section).flatMap(row=>names(row[0])).sort(),expected.slice().sort(),section);
}

test('every scheduled case and targeted scenario has an explicit review',()=>{
  const full=select([],{full:true,qa:true}).cases;
  check('plan',[...full,...fixtures,...select([],{lab:true}).cases]);
  check('extras',nativeScenarios);
  check('perf',performanceCases(full));
  const plan=text('tools/harness/run.mjs').match(/level:'store',cases:\[(.*?)\],uncertain:/);
  check('store',[...plan[1].matchAll(/'([a-z][a-z-]+)'/g)].map(m=>m[1]));
});

test('public cases and every smoke, native unit and quality framework source have owners',()=>{
  for(const [key,name] of [['public','playback-quality-reference-manifest.example'],
      ['template','private/reference-manifest.template']])
    check(key,json('docs/qa/'+name+'.json').cases.map(r=>r.caseId));
  const smoke=text('tools/quality-run/run-native-headless-harness-smoke-test.ps1');
  const ids=[...smoke.matchAll(/['"](local\/[\w-]+[a-z0-9])['"]/g)].map(m=>m[1]);
  check('native',[...new Set(ids)]);
  check('nativeTests',files('tests/NoiraPlayer.Native.Tests/','Tests.cpp').map(n=>n+'Tests'));
  check('coreQuality',files('tests/NoiraPlayer.Core.Tests/PlaybackQuality/','Tests.cs').map(n=>n+'Tests'));
  check('qualityTools',[...files('tools/quality-run/','.tests.ps1'),'run-playback-quality-cli-smoke-test']);
});

test('the metric audit includes each catalog signal, each expectation and every ordered event tuple',()=>{
  const cs=type=>text('src/NoiraPlayer.Quality/PlaybackQuality/PlaybackQuality'+type+'.cs');
  const catalog=cs('SignalCatalog');
  const actual={report:[],model:[],expected:[]};
  for(const [,report,key] of catalog.matchAll(/new PlaybackQuality(Report)?SignalDescriptor\("([^"]+)"/g))
    actual[report?'report':'model'].push(key);
  for(const [,name,body] of cs('Expected').matchAll(/public sealed class PlaybackQuality(\w+)\s*\{([\s\S]*?)\n    \}/g))
    for(const [,property] of body.matchAll(/public [\w<>?]+ (\w+)\s*\{/g))
      actual.expected.push(name+'.'+property);
  for(const [section,keys] of Object.entries(actual)) {
    const reviewed=table(signals,section).flatMap(([prefix,fields])=>
      names(fields).map(k=>names(prefix)[0]+'.'+k));
    assert.deepEqual(reviewed.sort(),keys.sort(),section);
  }
  const events=json('contracts/playback-diagnostics.json').events;
  const ordered=rows=>rows.sort(([a],[b])=>a.localeCompare(b));
  const audited=table(signals,'diagnostics').map(([k,fields])=>[names(k)[0],names(fields)]);
  assert.deepEqual(ordered(audited),ordered(Object.entries(events)));
});
