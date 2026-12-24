import {test} from 'node:test';
import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
import {assessNative} from './native.mjs';
import {checkAttempt} from './identity.mjs';
import {verifiedInputs,windowEvidence} from './remote-evidence.mjs';
import {inspect,auditXaml,nativeRegions,projectedTarget,coverage} from '../../src/NoiraPlayer.Web/harness/focus-contract.mjs';
import {scan} from '../../src/NoiraPlayer.Web/harness/focus-audit.mjs';
import {checkInteractionChanges} from '../../src/NoiraPlayer.Web/harness/interaction-audit.mjs';

test('a changed grid exit needs a new directional expectation in its own journey',()=>{
  const web='src/NoiraPlayer.Web/';
  const grid={id:'library-grid:*',type:'grid',journey:'library'};
  const old="const paths={library:[['ArrowLeft','first']],search:[]};";
  const path={before:old,after:old,added:[]};
  const changes=new Map([
    [web+'src/focus/regions.json',{before:JSON.stringify([{...grid,exits:{left:['$guide']}}]),after:JSON.stringify([grid])}],
    [web+'harness/focus-regression.mjs',path],
    [web+'src/focus/entryPolicy.test.ts',{added:["expect(exit).toBeUndefined();"]}],
  ]);
  for(const after of [old,old+' // new title',old.replaceAll("'",'"'),old.replace('search:[]',"search:[['ArrowLeft','search']]"),
    old.replace('ArrowLeft','ArrowUp'),old.replace("['ArrowLeft','first']",'')]){
    path.after=after;
    assert.ok(checkInteractionChanges(changes).issues.includes('missing-edge-case:library-grid:*:library:Left'));
  }
  path.after=old.replace("['ArrowLeft','first']","['ArrowLeft','first'],['ArrowLeft','first']");
  assert.equal(checkInteractionChanges(changes).status,'pass');
});

test('interaction edits need assertions on the affected platform; cosmetic CSS does not',()=>{
  const changes=new Map([['src/NoiraPlayer.Web/src/styles.css',{layout:false}]]);
  assert.equal(checkInteractionChanges(changes).status,'pass');
  changes.set('src/NoiraPlayer.Web/src/components/Guide.tsx',{lines:['onNavigate={go}']});
  changes.set('src/NoiraPlayer.Web/src/focus/focusPolicy.test.ts',{added:["it('renamed',()=>{"]});
  changes.set('src/NoiraPlayer.Core/Input/GamepadInputNormalizer.cs',{});
  assert.deepEqual(checkInteractionChanges(changes).issues,[
    'missing-web-interaction-assertion','missing-browser-interaction-assertion','missing-native-interaction-assertion']);
});

test('arrival at the first tile is not evidence of attempting to cross its left edge',()=>{
  const step=(key,action)=>({scope:'library-grid:films',active:key,expected:key,action,
    issues:[],controls:[],grid:[{items:[{key:'first'},{key:'second'}]}]});
  const trace=[step('second','start'),step('first','ArrowLeft')];
  assert.ok(coverage([{trace}]).untestedLeftEdges.includes('library-grid:*'));
  trace.push(step('first','moveLeft'));
  assert.ok(!coverage([{trace}]).untestedLeftEdges.includes('library-grid:*'));
  trace.at(-1).issues.push('grid-edge-scrolled');
  assert.ok(coverage([{trace}]).untestedLeftEdges.includes('library-grid:*'));
});

test('tab residency is not an input, data or focus authority',()=>{
  const host='components/BrowseTabHost.tsx';
  assert.ok(scan(host,"import {requestBridge} from '../bridge';").issues.includes('components/BrowseTabHost:tab-host-dependency'));
  assert.ok(scan(host,"shell.restoreFocus(key)").issues.includes('components/BrowseTabHost:tab-host-authority'));
  assert.ok(scan(host,"window.addEventListener('keydown', press)").issues.includes('components/BrowseTabHost:outside-focus-system'));
  assert.ok(scan('navigation/browseTabs.ts',"import {useState} from 'react';").issues.includes('navigation/browseTabs:policy-dependency'));
});

test('focus policies stay DOM free and focus adapters cannot own presentation',()=>{
  const policy='focus/regionNavigation.ts', adapter='focus/FocusScope.tsx';
  assert.deepEqual(scan(policy,"import regions from './regions.json';").issues,[]);
  assert.deepEqual(scan(adapter,'getComputedStyle(root)').issues,[]);
  assert.ok(scan(policy,'getComputedStyle(root)').issues.includes('focus/regionNavigation:policy-dom'));
  assert.ok(scan(policy,"import {useRef} from 'react';").issues.includes('focus/regionNavigation:policy-dependency'));
  assert.ok(scan(adapter,"import {feedback} from '../components/feedback';").issues.includes('focus/FocusScope:view-dependency'));
  assert.ok(scan(adapter,"node.setAttribute('data-active-row', '')").issues.includes('focus/FocusScope:presentation-marker'));
});

test('a strict-valid native report cannot hide pre-open failure, missing samples or replay',()=>{
  const caseId='local/example', revision='source-attempt';
  const manifest={cases:[{caseId,executionRequirement:{scenario:'playback'}}]};
  const validation={isValid:true,executionValid:true,structureValid:true,expectedCaseCount:1,
    reportCount:1,matchedCaseCount:1,executionCoverage:{attemptedCaseCount:1}};
  const assess=(change,sourceRevision=revision)=>assessNative(manifest,validation,[{caseMetadata:{caseId},
    report:{runId:caseId,environment:{sourceRevision},result:'pass',execution:{runner:'native-headless',
      evidenceLevel:'native-playback',attemptId:'a'.repeat(32),scenario:'playback',sourceOpenAttempted:true,
      sourceOpened:true,nativeGraphOpened:true,playbackSampleObserved:true,status:'completed',...change}}}],revision);
  assert.equal(assess({}).status,'pass');
  for(const mutation of [{status:'failed'},{sourceOpened:false},{playbackSampleObserved:false},{attemptId:''}])
    assert.equal(assess(mutation).status,'fail');
  assert.equal(assess({},'old').status,'fail');
});

test('Windows recovery cannot be inferred from a passing FFmpeg report or a retry alone',()=>{
  const caseId='local/windows-demux-read-error-recovery-after-pause';
  const manifest={cases:[{caseId,executionRequirement:{scenario:'playback'}}]};
  const validation={isValid:true,executionValid:true,structureValid:true,expectedCaseCount:1,
    reportCount:1,matchedCaseCount:1,executionCoverage:{attemptedCaseCount:1}};
  const assess=(change,provider='windows-loopback-avio')=>assessNative(manifest,validation,[{caseMetadata:{caseId},
    report:{runId:caseId,environment:{sourceRevision:'test'},result:'pass',
      buffers:{playbackTransportProvider:provider,playbackTransportCallEvidenceStatus:'available'},
      readRecovery:{readErrorCount:1,readRetryCount:1,readRecoveryCount:1,fatalReadErrorCode:0,...change},
      execution:{runner:'native-headless',evidenceLevel:'native-playback',attemptId:'a'.repeat(32),
        scenario:'playback',sourceOpenAttempted:true,sourceOpened:true,nativeGraphOpened:true,
        playbackSampleObserved:true,status:'completed'}}}],'test').status;
  assert.equal(assess({}),'pass');
  assert.equal(assess({},'instrumented-ffmpeg-avio'),'fail');
  for(const mutation of [{readErrorCount:0},{readRetryCount:11},{readRecoveryCount:0},{fatalReadErrorCode:-5}])
    assert.equal(assess(mutation),'fail');
});

test('cannot splice the installed DLL, Web assets, scenario or run',()=>{
  const files=[['app','a'],['dll','b'],['web','c']];
  const row={run:'d'.repeat(32),category:'hdr',files};
  const check=change=>checkAttempt({...row,...change},row,'category','hdr',files);
  check({});
  for(const change of [{files:files.slice(0,2)},{files:[files[0],files[2]]},{category:'sdr'},{run:'f'.repeat(32)}])
    assert.throws(()=>check(change));
});

test('pause/resume and three taps require a single delayed native seek and completion',()=>{
  const rows=['1 pause','2 page-input pause GamepadA','3 paused','4 resume','5 page-input resume GamepadA',
    '6 seek','7 page-input seek GamepadDPadRight','127 page-input seek GamepadDPadRight',
    '247 page-input seek GamepadDPadLeft','747 seek-start 100000000','800 seek-complete'];
  assert.ok(verifiedInputs(rows));
  for(const row of rows) assert.ok(!verifiedInputs(rows.filter(r=>r!==row)));
  assert.ok(!verifiedInputs([...rows,rows[6]]));
  assert.ok(!verifiedInputs(rows.toSpliced(6,1,'7 page-input seek GamepadDPadLeft')));
  assert.ok(!verifiedInputs(rows.toSpliced(9,1,'600 seek-start 100000000')));
  assert.ok(!verifiedInputs(rows.toSpliced(7,0,'12 seek-start 100000000','40 seek-complete')));
});

test('prolonged natural stillness or silence cannot masquerade as continuous output',()=>{
  const rows=['clock 0 0'];
  for(let i=0;i<600;i++) rows.push('a '+i*100000+' '+(i<100?45:0)+' 480 0','v '+i*100000+' 333');
  const evidence=windowEvidence(rows,0,6000);
  assert.ok(evidence.maxQuietMs>3000 && evidence.maxStaticMs>2000 && evidence.audioGapMs<60);
});

test('the runtime alone commits DOM focus; even adapters cannot dispatch synthetic keys or restore a second engine',()=>{
  for(const file of ['focus/adapter.ts','pages/HomePage.tsx']){
    for(const [source,rule] of [
      ["import('@noriginmedia/norigin-spatial-navigation')",'direct-spatial-import'],
      ["new KeyboardEvent('keydown')",'synthetic-keyboard'],
      ['owner.focus()','owner-focus-write'],
      ["node.dataset.focused='true'",'owner-marker-write'],
      ["node.setAttribute('data-focused','true')",'owner-marker-write'],
      ['delete node.dataset.focused','owner-marker-write'],
    ]) assert.ok(scan(file,source).issues.some(issue=>issue.endsWith(':'+rule)));
  }
  assert.deepEqual(scan('focus/focusRuntime.ts',"node.dataset.focused='true';node.focus()").issues,[]);
});

test('new scopes, raw buttons, page navigation shortcuts and native controls require review',()=>{
  for (const [file,source] of [
    ['pages/HomePage', 'const v=<main onKeyDownCapture={handleCardKey}/>'],
    ['components/MediaRow', 'track.scrollLeft = 12'],
    ['components/MediaRow', 'const row=<section onFocusCapture={expand}/>'],
    ['pages/LibraryPage', 'card.scrollIntoView()'],
    ['pages/SearchPage', 'const v=<input onKeyDown={handleKeyDown}/>'],
    ['components/MediaCard', 'const v=<button className="resume-info" tabIndex={-1}/>'],
    ['components/AuthViews', 'registry.requestMoveFocus(failed)'],
    ['components/BrowseShell', "window.addEventListener('keydown', onPageKey)"],
  ]) assert.ok(scan(file+'.tsx',source).issues.includes(file+':outside-focus-system'));
  assert.ok(scan('pages/HomePage.tsx',"import { setFocus as bypass } from '@noriginmedia/norigin-spatial-navigation';")
    .issues.includes('pages/HomePage:direct-spatial-import'));
  for(const jsx of ['<button/>','<div role="button"/>','<FocusScope scopeKey={key} orderedKeys={keys}/>',
    '<div onKeyDown={go}/>','<div data-focus-scope="local"/>'])
    assert.ok(scan('components/Example.tsx','const v='+jsx).issues.length);
  assert.ok(scan('components/Example.tsx',"if (e.key==='ArrowDown') node.focus()").issues.length);
  const page=new URL('../../src/NoiraPlayer.App/Views/PlaybackPage.xaml',import.meta.url);
  assert.deepEqual(auditXaml(readFileSync(page,'utf8')),[]);
  const xaml=Object.values(nativeRegions).flat().map(name=>'<Button x:Name="'+name+'"/>').join('');
  assert.deepEqual(auditXaml(xaml),[]);
  assert.ok(auditXaml(xaml+'<Button/>').length);
});

test('a pointer shortcut requires a real same-scope owner and must not acquire tab or spatial focus',()=>{
  const scope='favorites-results',key='favorite-card:a';
  const state={active:key,lit:[key],visible:true,scopes:[scope],controls:[{scope,key}]};
  const shortcut={scope,owner:key,command:'details',tabIndex:-1,registered:false};
  assert.deepEqual(inspect({...state,shortcuts:[shortcut]},key),[]);
  for(const invalid of [{owner:'missing'},{scope:'home-guide'},{tabIndex:0},{registered:true},{command:'other'}])
    assert.ok(inspect({...state,shortcuts:[{...shortcut,...invalid}]},key).some(x=>x.startsWith('invalid-shortcut:')));
});

test('wrong card, occlusion, duplicate highlight, modal leak and a swallowed first key fail',()=>{
  const scope='favorites-results',a='favorite-card:a',b='favorite-card:b';
  const state={active:a,lit:[a],visible:true,scopes:[scope],controls:[a,b].map(key=>({scope,key}))};
  assert.deepEqual(inspect(state,a),[]);
  const clip={top:154,bottom:1026,left:0,right:1920,safeTop:154,safeHeight:872};
  const viewport={clip,cardOwner:true,paint:{top:226,bottom:537,left:96,right:912},heading:160};
  assert.deepEqual(inspect({...state,viewport},a),[]);
  for(const [change,issue] of [[{cardOwner:false},'nested-card-focus'],[{heading:70},'clipped-heading'],
    [{paint:{...viewport.paint,top:120}},'clipped-visual'],[{paint:{...viewport.paint,bottom:1030}},'clipped-visual']])
    assert.ok(inspect({...state,viewport:{...viewport,...change}},a).includes(issue));
  assert.ok(inspect(state,b).includes('wrong-target'));
  for(const change of [{visible:false},{lit:[a,b]},{modal:false},{controls:[...state.controls,{key:'',scope}]}])
    assert.ok(inspect({...state,...change},a).length);
});

test('painted rows catch skipped rails, wrong columns, stale reverse and reversed order',()=>{
  const rows=['resume','latest','nextUp'].map((name,i)=>({
    scope:'home-row:'+name,items:(i===2?[0]:[0,200,400]).map((x,j)=>({key:name+j,x})),
  }));
  rows[1].items[2].x=590;
  const before={rows,scope:rows[0].scope,active:'resume2'};
  assert.equal(projectedTarget([before],'ArrowDown'),'latest2');
  assert.equal(projectedTarget([before],'ArrowRight'),'resume2');
  const middle={rows,scope:rows[1].scope,active:'latest2',action:'ArrowDown'};
  const end={rows,scope:rows[2].scope,active:'nextUp0',action:'ArrowDown'};
  assert.equal(projectedTarget([middle,end],'ArrowUp'),'latest2');
  assert.equal(projectedTarget([middle,{...end,action:'ArrowLeft'}],'ArrowUp'),'latest0');
  assert.ok(inspect({rows:rows.reverse(),scopes:[],controls:[],lit:[]}).includes('wrong-rail-order'));
});
