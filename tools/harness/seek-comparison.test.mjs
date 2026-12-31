import {sumSeekDrops,continuityMeasurement} from './drop-counts.mjs';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,readFileSync,readdirSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {compare,timing} from './seek/compare-seeks.mjs';
import {plan,buildPlans} from './seek/seek-plan.mjs';
import {prepareSelections} from './integration/serve-seek.mjs';
import {checkStages,checkAgainstReference,checkSeeks,summarizePairs} from './seek/check-seeks.mjs';

const sample={codec:'hevc',width:3840,height:2160,profile:0,pq:true,rate:24,
  plan:plan([0,16,34,55,73,89],24)};
const trace=[
  '1 cold-start','2 lab-authenticated','3 search','4 card-click','5 play-click','6 navigated',
  '7 seek-source codec=hevc width=3840 height=2160 rate=24 range=Hdr10 profile=0',
  ...sample.plan.flatMap(({target,depth},i)=>[
    (8+4*i)+' seek-probe request='+target+' from=100',
    (9+4*i)+' seek-start '+target,(10+4*i)+' seek-complete',
    (11+4*i)+' seek-result target='+target+' first='+target+' recovery='+(depth*10)+' execution=40 reposition=10 preroll=30 skipped='+depth+
      ' drops='+depth+' hit=False hw=100 sw=0 video='+(target+4)+' audio='+(target+5)+' errors=0 retries=0 decode50=3 read50=0 read95=1'
  ]),
  '45 stop-report accepted','46 returned'
];

test('seek plan balances the order and requires room before the next keyframe',()=>{
  assert.deepEqual(sample.plan.map(p=>p.depth),[8,62,8,62,62,8,62,8]);
  assert.throws(()=>plan([0,16,17,34,35,55,56,73,74],24));
});

test('the PC seek fixture writes only the planned viewer targets, in plan order',async t=>{
  const work=mkdtempSync(join(tmpdir(),'Noira-seek-'));
  t.after(()=>rmSync(work,{recursive:true,force:true}));
  const movies=join(work,'movies');
  const plans=['first','second'].map((label,i)=>({label,hash:String(i).repeat(64),
    plan:plan([0,16,34,55,73,89],24,62-i)}));
  const credentials={username:'NoiraXbox',password:'test-viewer'};
  const user={Id:'7',HasPassword:true,Policy:{IsAdministrator:false}};
  const items=plans.map(({hash},i)=>({Id:String(10+i),Path:join(movies,hash+'.mkv')}));
  const api=async (path,body)=>{
    if(path==='/Users/New') {
      assert.deepEqual(body,{Name:credentials.username,Password:credentials.password});
      return user;
    }
    if(path==='/Users/AuthenticateByName'){
      assert.deepEqual(body,{Username:credentials.username,Pw:credentials.password});
      return {User:user};
    }
    if(path.startsWith('/Users/7/Items?')) return {Items:items.toReversed()};
    const item=items.find(m=>path==='/Users/7/Items/'+m.Id);
    assert(item);
    return {...item,Name:'Movie '+item.Id,MediaSources:[{Id:'source-'+item.Id}]};
  };
  const prepare=()=>prepareSelections(work,plans,{api,movies},credentials);
  user.Policy.IsAdministrator=true;
  await assert.rejects(prepare(),/non-admin/);
  assert.deepEqual(readdirSync(work),[]);
  user.Policy.IsAdministrator=false;
  await prepare();
  assert.deepEqual(readdirSync(work).sort(),['first.selection.json','second.selection.json']);
  const schema=JSON.parse(readFileSync(new URL('../../contracts/bridge/messages.schema.json',import.meta.url)));
  for(const [i,{label,plan}] of plans.entries()){
    const id=items[i].Id;
    const pin=JSON.parse(readFileSync(join(work,label+'.selection.json')));
    assert.deepEqual(Object.keys(pin).sort(),schema.$defs.LocalSeekTarget.required.toSorted());
    assert.deepEqual(pin,
      {itemId:id,sourceId:'source-'+id,name:'Movie '+id,seekTargets:plan.map(p=>p.target)});
  }
});

test('the seek comparison rejects a single clip or unsafe paths before probing media',()=>{
  assert.throws(()=>buildPlans('',[{}]),/distinct/);
  assert.throws(()=>buildPlans('',[{hash:'A'.repeat(64),label:'../escape'},{}]),/Invalid clip/);
  assert.throws(()=>buildPlans('',[{hash:'../movie',label:'valid'},{}]),/Invalid clip/);
});

test('subtract preroll per seek, rejecting bad rows before other windows can mask them',()=>{
  const rows=[{drops:'96',skipped:'96'},{drops:'100',skipped:'96'},{drops:3,skipped:0}];
  assert.equal(sumSeekDrops(rows),7);
  for(const bad of [{drops:95,skipped:96},{drops:1},{skipped:1},{drops:'',skipped:'0'},
      {drops:2,skipped:-1},{drops:'1.5',skipped:'0'},{drops:4,preroll:96}])
    assert.throws(()=>sumSeekDrops([...rows,bad]),/Invalid seek drop counters/);
  const fields={maxFrameGapMs:'45',droppedVideoFrames:'100',seekPrerollDroppedFrames:'96'};
  assert.deepEqual(continuityMeasurement(fields),{gap:45,drops:4});
  assert.throws(()=>continuityMeasurement({...fields,seekPrerollDroppedFrames:null}));
});

test('seek report counts complete pairs and drops both sides of a contaminated pair',()=>{
  const result=checkSeeks(sample,trace);
  assert.equal(summarizePairs(result).pairedDeltaMs,540);
  for(const mismatch of ['hit=True','skipped=4','errors=1','retries=1']){
    const lines=trace.slice();
    lines[10]=lines[10].replace(new RegExp(mismatch.split('=')[0]+'=\\w+'),mismatch);
    assert.equal(summarizePairs(checkSeeks(sample,lines)).pairs,3);
  }
  assert.throws(()=>checkSeeks(sample,trace.map(l=>l.replace('skipped=8 ','skipped=31 '))));
  assert.throws(()=>checkSeeks(sample,trace.slice(0,-1)));
  assert.throws(()=>checkSeeks({...sample,profile:5},trace));
  assert.throws(()=>checkSeeks(sample,trace.map(l=>l.replace('recovery=80 ','recovery=NaN '))));
});

test('reduced HEVC work needs a complete baseline and the same actual landing',()=>{
  const reduced=trace.map(l=>l.replace('skipped=62 drops=62','skipped=31 drops=31'));
  assert.equal(summarizePairs(checkSeeks(sample,reduced)).pairs,0);
  const rows=checkAgainstReference(sample,reduced,trace);
  assert.deepEqual(rows.map(row=>row.omitted),[0,31,0,31,31,0,31,0]);
  assert.throws(()=>checkAgainstReference(sample,reduced,reduced));
  assert.throws(()=>checkAgainstReference(sample,reduced,trace.slice(0,-1)));
  for(const [a,b] of [['hit=False','hit=True'],['retries=0','retries=1'],['errors=0','errors=1'],
      ['skipped=31','skipped=0'],['first='+sample.plan[1].target,'first='+(sample.plan[1].target-1)]]) {
    assert.throws(()=>checkAgainstReference(sample,reduced.map(l=>l.replace(a,b)),trace));
  }
  const avc=lines=>lines.map(l=>l.replace('codec=hevc','codec=h264'));
  assert.throws(()=>checkAgainstReference({...sample,codec:'h264'},avc(reduced),avc(trace)));
});

test('six-source gate compares identical media, keeps the slow tail and rejects incomplete evidence',()=>{
  assert.deepEqual(timing(Array.from({length:20},(_,i)=>({recovery:20-i}))),
    {n:20,mean:10.5,median:10.5,p95:19,max:20});
  const plans=[],runs={},files={};
  for(const [i,range] of ['DolbyVisionProfile5','DolbyVisionWithHdr10Fallback','Hdr10','Sdr','Sdr','Sdr'].entries()){
    const profile=[5,8,0,0,0,0][i],codec=i<4?'hevc':'h264',label='sample-'+i;
    plans.push({...sample,label,hash:String(i).repeat(64),codec,profile,pq:i===2});
    const reference=label+'-a',candidate=label+'-b';
    runs[label]={reference,candidate};
    files[reference]=trace.join('\n').replace('codec=hevc','codec='+codec)
      .replace('range=Hdr10 profile=0','range='+range+' profile='+profile);
    files[candidate]=files[reference].replaceAll('recovery=620','recovery=310');
  }
  files.a=files.b=JSON.stringify(plans);
  const manifest={plan:'b',referencePlan:'a',device:'xbox',runs};
  const check=()=>compare(manifest,f=>files[f]);
  assert.deepEqual(check().issues,[]);
  assert.equal(check().overall.candidate.n,48);
  files['sample-0-b']=files['sample-0-b'].replaceAll('recovery=310','recovery=1200');
  assert(check().issues.includes('p95 > 1000 ms'));
  files.a=files.a.replace('sample-0','changed');
  assert.throws(check);
  files.a=files.b;
  delete runs['sample-1'];
  assert.throws(check);
});

test('seek probes must belong to this presentation and have transport evidence',()=>{
  const rows=checkSeeks(sample,trace);
  const log=rows.map(r=>'target='+r.target+' total=30 frames='+(+r.skipped+1)+
    ' audio=10 decode=15 packet=3 send=9 receive=1 material=1 export=1 wait=1 render=2 present=2 io=4 evidence=1');
  assert.equal(checkStages(rows,log).length,8);
  assert.throws(()=>checkStages(rows,log.slice(1)));
  for(const [from,to] of [['total=30','total=31'],['evidence=1','evidence=0'],['frames=63','frames=62'],
      ['io=4','io=NaN'],['target=','target=1']])
    assert.throws(()=>checkStages(rows,log.map(l=>l.replace(from,to))));
});
