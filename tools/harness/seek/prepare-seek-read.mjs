// Materialize the same playback and recovery sources on both sides. Patches
// apply only to new ignored directories. Never stage, reset or edit a checkout.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {cpSync,mkdirSync,mkdtempSync,readFileSync,readdirSync,writeFileSync} from 'node:fs';
import {dirname,join,relative,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';

const here=dirname(fileURLToPath(import.meta.url)),root=resolve(here,'../../..');
const [source,mode='both']=process.argv.slice(2);
assert(source && ['both','window','retry','current'].includes(mode),'Expected lab checkout and both|window|retry|current');
const lab=resolve(source);
// Both optimizations are already in main. Rebuild the original reader
// independently of today's working copy, including its recovery-only delta.
const baseline='3031f508c32ce6785fa2e270ec129737af3d99fe';
const git=(cwd,...args)=>execFileSync('git',args,{cwd,encoding:'utf8',windowsHide:true});
const head=git(root,'rev-parse','HEAD').trim();
assert.equal(git(lab,'rev-parse','HEAD').trim(),head,'Use checkouts with a common HEAD');
const native='src/NoiraPlayer.Native',test='tests/NoiraPlayer.Native.Tests/NativePlaybackGraphHeadlessSmokeTests.cpp';
const builder='tools/quality-run/run-native-headless-harness-smoke-test.ps1';
const read=f=>readFileSync(f,'utf8').replaceAll('\r','');
assert(read(join(lab,builder)).includes('BuildHelperOnly'));
assert(read(join(lab,native,'Media/HttpMediaInput.h')).includes('SetReadRetryPolicy'));
assert.equal(git(root,'cat-file','-t',baseline).trim(),'commit','Full history required for the reader baseline');
const temp=join(root,'.private/seek-net');
mkdirSync(temp,{recursive:true});
const dir=mkdtempSync(join(temp,'ab-')),ref=join(dir,'reference'),cand=join(dir,'candidate');
function save(file,text){
  mkdirSync(dirname(file),{recursive:true});
  writeFileSync(file,text);
}
function combine(file) {
  const a=read(join(lab,file)),b=read(join(root,file));
  if(a===b) return a;
  const base=git(root,'show',head+':'+file).replaceAll('\r','');
  if(base===a) return b;
  if(base===b) return a;
  const paths=['recovery','base','playback'].map(name=>join(dir,name+'.tmp'));
  [a,base,b].forEach((text,i)=>save(paths[i],text));
  return git(root,'merge-file','-p',...paths);
}
for(const sub of [native,native+'/Media',native+'/Media/DolbyVision']){
  for(const name of readdirSync(join(lab,sub),{withFileTypes:true})){
    if(!name.isFile()||!/[.](h|cpp|config)$/.test(name.name)) continue;
    const file=sub+'/'+name.name;
    // The headless helper uses the lab's offscreen device resources.
    // Historical variants start with the recovery reader before either patch.
    // Remove the two post-trial call sites from the reference graph.
    const reader=/^(FfmpegMediaSource|HttpMediaInput|MediaReadAhead|ReadAheadBlocks|SecureMediaStream|ReadAheadMemory|ReadAheadPolicy)\./.test(name.name);
    let text=reader ? git(root,'show',baseline+':'+file).replaceAll('\r','')
      : sub===native ? read(join(lab,file)) : combine(file);
    if(name.name==='PlaybackGraph.cpp') text=text.replace(
      / +if \(synchronousPreroll && !m_paused && !m_lastSeekReplaySnapshot.Hit\)\n +m_mediaSource.PrimeForSeek\(m_pauseWaiting\);\n/,'');
    if(name.name==='PlaybackGraph.cpp'){
      const i=text.indexOf('                    // Keep the real frame interval');
      const j=text.indexOf('                    if (!RenderNextFrame() && !m_mediaSource.SeekWaiting())',i);
      assert(i>=0 && j>i,'Missing render rebuffer block');
      text=text.slice(0,i)+text.slice(j);
    }
    save(join(ref,file),text);
  }
}
save(join(ref,test),combine(test));
for(const file of [builder,'tools/quality-run/NativeTestTools.ps1']) save(join(ref,file),read(join(lab,file)));
function patch(folder,name){
  const dest=relative(root,folder).replaceAll('\\','/');
  git(root,'-c','core.autocrlf=false','apply','--directory='+dest,join(here,'archive',name+'.patch'));
}
patch(ref,'RecoveryReader');
if(mode==='retry') patch(ref,'SeekReadAhead');
cpSync(ref,cand,{recursive:true});
if(mode!=='retry') patch(cand,'SeekReadAhead');
if(mode!=='window') patch(cand,'SeekPreparedRetry');
if(mode==='current'){
  // Compare the previous complete candidate to the actual working copies.
  cpSync(cand,ref,{recursive:true});
  for(const entry of readdirSync(join(root,native,'Media'),{withFileTypes:true})){
    if(entry.isFile() && /\.(h|cpp)$/.test(entry.name)){
      const file=join(native,'Media',entry.name);
      save(join(cand,file),read(join(root,file)));
    }
  }
}
console.log(JSON.stringify({dir,ref,cand,head,mode,baseline}));
