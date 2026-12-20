import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { digest } from './identity.mjs';
import { videoEncoder } from './fixture-video.mjs';

const hash = text => typeof text==='string' && /^[A-F0-9]{64}$/.test(text);
const phases='missing,play,paused,held,resume,seek,stop';
function validTrace(sample,hdr) {
  const rows=sample?.rows;
  if (!hash(sample?.clip) || !Array.isArray(rows) || rows.length!==7 ||
      rows.map(r=>r?.phase).join(',')!==phases) return false;
  const [missing,play,pause,held,resume,seek,stop]=rows;
  if(missing.state!==5 || stop.state!==0) return false;
  for (const frame of [play,pause,held,resume,seek]) {
    if (frame.width!==640 || frame.height!==360 ||
        (hdr ? frame.codec!=='hevc' || frame.range!=='HDR10' || frame.transfer!=='smpte2084'
             : frame.codec!=='h264' || frame.range!=='SDR')) return false;
    if (![frame.position,frame.audioClock,frame.video,frame.decoded,frame.rendered,frame.audio]
        .every(n=>Number.isSafeInteger(n) && n>0) || frame.decoded<frame.rendered ||
        frame.rendered<15 || Math.abs(frame.position-frame.video)>1500000 ||
        Math.abs(frame.position-frame.audioClock)>1500000) return false;
  }
  return play.position>=10000000 && pause.position>=play.position &&
    pause.position===held.position && pause.rendered===held.rendered && pause.audioClock===held.audioClock &&
    resume.position>=17000000 && resume.position>held.position && resume.position<30000000 &&
    resume.rendered>=held.rendered+8 && resume.audio>held.audio &&
    Number.isSafeInteger(seek.first) && Math.abs(seek.first-44000000)<=500000 &&
    Number.isFinite(seek.recoveryMs) && seek.recoveryMs>=0 &&
    seek.position>=54000000 && seek.position<80000000;
}

export function validEngineEvidence(report,build) {
  return report?.environment==='unpacked-winrt' && report.msix===build && hash(build) &&
    hash(report.engine) && hash(report.metadata) && hash(report.probe) &&
    validTrace(report.sdr,false) && validTrace(report.hdr,true) && report.sdr.clip!==report.hdr.clip;
}

export function runStoreEngine(root,folder,receipt) {
  const stage=join(dirname(receipt.package),'verify');
  const sha=path=>digest(readFileSync(path));
  const run=(exe,args)=>execFileSync(exe,args,{cwd:root,encoding:'utf8',timeout:90000,
    windowsHide:true,stdio:'pipe'}).trim();
  const libs=run('pwsh.exe',['-NoProfile','-Command',
    '(Get-AppxPackage -Name Microsoft.VCLibs.140.00 | Where-Object Architecture -eq X64 | Select-Object -First 1).InstallLocation']);
  if (!libs) return {status:'unverified',reason:'missing-x64-vclibs'};
  run('cmd.exe',['/d','/c','tools\\harness\\build-store-engine.cmd',folder,stage]);
  const probe=join(folder,'engine.exe');
  const identity=()=>({msix:sha(receipt.package),engine:sha(join(stage,'NoiraPlayer.Native.dll')),
    metadata:sha(join(stage,'NoiraPlayer.Native.winmd')),probe:sha(probe)});
  const start=identity();
  function exercise(hdr) {
    const file=join(folder,hdr?'hdr.mp4':'sdr.mp4');
    run('ffmpeg',['-v','error','-nostdin','-f','lavfi','-i','testsrc2=s=640x360:r=30:d=8',
      '-f','lavfi','-i','anullsrc=r=48000:cl=stereo:d=8',...videoEncoder(hdr),
      '-preset','veryfast','-g','30','-c:a','aac','-movflags','+faststart',file]);
    const rows=run(probe,[stage,file,libs]).split(/\r?\n/).map(line=>JSON.parse(line));
    return {clip:sha(file),rows};
  }
  const result={...start,environment:'unpacked-winrt',sdr:exercise(false),hdr:exercise(true)};
  const ok=JSON.stringify(start)===JSON.stringify(identity()) && validEngineEvidence(result,receipt.sha256);
  return {...result,status:ok?'pass':'fail'};
}
