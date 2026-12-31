// Opt-in local measurement. No network, account, package registration,
// desktop mode change or automated playback of user library media.
import {nonPrerollDrops,playbackDrops} from './drop-counts.mjs';
import {spawnSync} from 'node:child_process';
import {createHash,randomUUID} from 'node:crypto';
import {createReadStream,mkdirSync,statSync,writeFileSync} from 'node:fs';
import {isAbsolute,join,resolve} from 'node:path';
import {parseArgs} from 'node:util';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {coversPresentation,labPresentation,summarizePresentation} from './presentation-timing.mjs';
import {displayEvidence} from './display-evidence.mjs';

const root=fileURLToPath(new URL('../..',import.meta.url));
const helperName='NativePlaybackGraphHeadlessSmokeTests.exe';
function run(exe,args,env=process.env){
  const r=spawnSync(exe,args,{cwd:root,encoding:'utf8',windowsHide:true,timeout:300000,env});
  if(r.status!==0) throw Error('Probe step failed: '+(r.error?.code??r.status));
  return r;
}
function build(){
  const {stdout}=run('pwsh.exe',['-NoProfile','-File','tools/quality-run/run-native-headless-harness-smoke-test.ps1',
    '-BuildConfiguration','Release','-BuildHelperOnly','-IsolatedOutput']);
  const id=stdout.match(/Isolated native evidence: .*[/\\](native-headless-smoke-[a-f0-9]{32})\s*$/m)?.[1];
  if(!id) throw Error('Missing isolated native helper');
  return join(root,'artifacts/quality-run',id,'native-helper',helperName);
}
async function hash(path){
  const digest=createHash('sha256');
  for await(const bytes of createReadStream(path)) digest.update(bytes);
  return digest.digest('hex');
}
function local(name){
  const path=resolve(name);
  if(!isAbsolute(path)||path.startsWith('\\\\')||!statSync(path).isFile()) throw Error('Expected a local file');
  return path;
}

// Encode once. The second file changes the VUI and container colour tags
// while retaining the same coded pictures, audio packets and timestamps.
function generate(folder,seconds){
  const video=join(folder,'encoded.mkv'),pq=join(folder,'pq.mkv'),sdr=join(folder,'sdr.mkv');
  const ff=['-v','error','-nostdin','-n'];
  run('ffmpeg',[...ff,'-f','lavfi','-i','testsrc2=s=960x408:r=24000/1001',
    '-f','lavfi','-i','anullsrc=r=48000:cl=5.1','-t',String(seconds+2),
    '-vf','scale=3840:1636:flags=neighbor,format=yuv420p10le',
    '-c:v','libx265','-preset','ultrafast','-crf','20','-x265-params',
    'log-level=error:pools=4:colorprim=bt2020:transfer=smpte2084:colormatrix=bt2020nc',
    '-color_primaries','bt2020','-color_trc','smpte2084','-colorspace','bt2020nc',
    '-c:a','dca','-strict','-2','-b:a','1509k',video]);
  // Remux both sides. Some encoders write VUI but omit the first stream's
  // Matroska colour fields, which would make the open and frame paths differ.
  run('ffmpeg',[...ff,'-i',video,'-map','0','-c','copy','-bsf:v',
    'hevc_metadata=colour_primaries=9:transfer_characteristics=16:matrix_coefficients=9',
    '-color_primaries','bt2020','-color_trc','smpte2084','-colorspace','bt2020nc',pq]);
  run('ffmpeg',[...ff,'-i',video,'-map','0','-c','copy','-bsf:v',
    'hevc_metadata=colour_primaries=1:transfer_characteristics=1:matrix_coefficients=1',
    '-color_primaries','bt709','-color_trc','bt709','-colorspace','bt709',sdr]);
  return {pq,sdr};
}

function measure(helper,file,mode,seconds,sweep){
  const {stdout,stderr}=run(helper,['--stream-url',pathToFileURL(file).href,'--duration-seconds',String(seconds),
    '--presentation-window',mode,...(sweep?['--presentation-sweep']:[])],{...process.env,NOIRA_LAB_SAMPLES:'1'});
  const m=Object.fromEntries(stdout.trim().split(/\s+/).map(x=>x.split('=')));
  const expected=mode==='pq';
  const samples=[],queue=[];
  for(const line of stderr.split(/\r?\n/)){
    if(line.startsWith('labSample ')){
      const values=line.split(' ').slice(1).map(Number);
      const [ms,frames,total,video,audio,buffers]=values;
      const preroll=values[14];
      samples.push({ms,frames,total,preroll,drops:nonPrerollDrops(total,preroll),rawLeadMs:(audio-video)/10000,buffers});
    }else if(line.startsWith('labQueue ')){
      const [requested,applied,submitted,matched,window,hz,wait]=line.split(' ').slice(1).map(Number);
      queue.push({requested,applied,submitted,matched,window,refreshHz:hz||null,returnToDisplayMs:window?wait:null});
    }else labPresentation(line,samples.at(-1));
  }
  const steady=samples.filter(s=>s.ms>=2000&&s.buffers&&s.frames);
  const p=summarizePresentation(steady);
  const evidence=displayEvidence(steady,{surface:m.presentationSurface==='desktop-composition'?'desktop':'offscreen',
    rate:+m.sourceFrameRate,modeHz:+m.presentationModeHz});
  const issues=[];
  if(playbackDrops(m)===null || samples.some(s=>s.drops===null)) issues.push('invalid-drop-counters');
  if(m.playbackFailed!=='0'||!+m.hardwareDecodedVideoFrames||+m.softwareDecodedVideoFrames) issues.push('playback');
  if(m.presentationSurface!=='desktop-composition'||m.sourceHdrKind!==(expected?'Hdr10':'Sdr')||
      +m.presentationPq!==Number(expected)) issues.push('color-path');
  if(!p||p.state!=='measured'||!p.refreshHz||p.estimateSamples<4||!coversPresentation(steady,2000,seconds*1000)||
     steady.at(-1)?.frames<=steady[0]?.frames) issues.push('insufficient-display-feedback');
  if(p?.queueLimit!==1) issues.push('queue-limit');
  if(sweep&&(queue.length!==3||queue.some((q,i)=>q.requested!==[1,3,1][i]||q.applied!==q.requested||
      q.window<8||!q.refreshHz))) issues.push('incomplete-queue-control');
  return {mode,issues,sourceFps:+m.sourceFrameRate,width:+m.sourceWidth,height:+m.sourceHeight,
    softwareCadenceHz:+m.displayRefreshRateHz,frames:+m.renderedVideoFrames,drops:playbackDrops(m),
    droppedVideoFrames:+m.droppedVideoFrames,seekPrerollDroppedFrames:+m.seekPrerollDroppedFrames,
    audioStarved:+m.audioStarvedPasses,videoStarved:+m.videoStarvedPasses,renderP99Ms:+m.renderIntervalMsP99,
    presentation:p??null,displayEvidence:evidence,samples,...(sweep?{queue}:{})};
}

const {values}=parseArgs({options:{
  pq:{type:'string'},sdr:{type:'string'},seconds:{type:'string',default:'10'},repeat:{type:'string',default:'1'},
  sweep:{type:'boolean'},helper:{type:'string'},help:{type:'boolean'}
}});
if(values.help){
  console.log('node tools/harness/measure-presentation.mjs [--pq local.mkv --sdr local.mkv] [--seconds 10] [--repeat 3] [--sweep] [--helper path]');
  process.exit(0);
}
const seconds=Number(values.seconds),repeat=Number(values.repeat);
if(!Number.isInteger(seconds)||seconds<5||seconds>60||!Number.isInteger(repeat)||repeat<1||repeat>5||
   !!values.pq!==!!values.sdr) throw Error('Provide a pair of local files or neither, 5-60 seconds, 1-5 repeats');
const folder=join(root,'artifacts','quality-run','presentation-'+randomUUID());
mkdirSync(folder,{recursive:true});
console.log('Local presentation evidence',folder);
const helper=values.helper?local(values.helper):build();
const files=values.pq?{pq:local(values.pq),sdr:local(values.sdr)}:generate(folder,seconds);
const manifest={helper:await hash(helper),pq:await hash(files.pq),sdr:await hash(files.sdr),generated:!values.pq,seconds,repeat};
const runs=[];
for(let i=0;i<repeat;i++){
  for(const mode of i%2?['sdr','pq']:['pq','sdr']){
    const result=measure(helper,files[mode],mode,seconds,values.sweep&&i===0&&mode==='sdr');
    runs.push(result);
    const {samples,...summary}=result;
    console.log(JSON.stringify({round:i+1,...summary}));
  }
}
const measured=runs.every(r=>!r.issues.length);
const evidence={state:measured?'measured':'unverified',manifest,runs};
writeFileSync(join(folder,'presentation.json'),JSON.stringify(evidence,null,2)+'\n',{flag:'wx'});
if(!measured) process.exitCode=2;
