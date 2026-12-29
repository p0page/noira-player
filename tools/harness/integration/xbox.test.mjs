import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { readAssistedDiagnostics } from '../release-evidence.mjs';
import { playbackTransitions, syncWindows } from './xbox-sync.mjs';

const cwd=fileURLToPath(new URL('.',import.meta.url));
const time=Date.now()-1000, nonce='a'.repeat(32);
const rows=[time+' 31 '+nonce+' 1 0 launch 1.2.3.0',time+' 31 '+nonce+' 2 0 session hidden hidden'];
test('assisted evidence reports event counts only, rejecting stale, gapped and mixed logs',()=>{
  const parse=lines=>readAssistedDiagnostics(lines,31,'1.2.3.0',time);
  assert.deepEqual({...parse(rows)},{launch:1,session:1});
  for(const invalid of [rows.slice(1),[rows[0],rows[1].replace(' 2 ',' 3 ')],
    [rows[0],rows[1].replace(nonce,'b'.repeat(32))],[...rows,...rows]]) assert.equal(parse(invalid),undefined);
  assert.equal(readAssistedDiagnostics(rows,31,'1.2.3.0',time+1),undefined);
  assert.equal(readAssistedDiagnostics(rows,32,'1.2.3.0',time),undefined);
});

test('exit history keeps receipts separate from return and omits private data',()=>{
  const log=[...rows];
  function add(id,body){log.push([time+log.length,31,nonce,log.length+1,id,body].join(' '))}
  add(1,'open server user item source 0 1 2');
  for(const event of ['version-switch','version-restore','view-unloading','engine-stop-begin',
      'engine-stop-end','return-pending','stop-report accepted'])add(1,event);
  add(0,'app-unhandled 8001010E');
  const parse=()=>readAssistedDiagnostics(log,31,'1.2.3.0',time);
  assert.ok(parse());
  const result=playbackTransitions(log);
  assert.deepEqual(result.at(-2),{elapsedMs:9,open:1,event:'stop-report',outcome:'accepted'});
  assert.deepEqual(result.at(-1),{elapsedMs:10,open:0,event:'app-unhandled',hresult:'8001010E'});
  assert.ok(!result.some(e=>e.event==='returned'));
  assert.doesNotMatch(JSON.stringify(result),/server|hidden|source|item|aaaa/);
  log[log.length-1]=log.at(-1).replace('8001010E','sensitive');
  assert.equal(parse(),undefined);
  log.pop();
  add(1,'returned');
  assert.equal(playbackTransitions(log).at(-1).event,'returned');
  for(let i=0;i<40;i++)add(i+2,'version-switch');
  assert.equal(playbackTransitions(log).length,32);
});

test('a failed read and retry can produce a stop receipt without leaving playback',()=>{
  const log=[...rows];
  function add(id,body){log.push([time+log.length,31,nonce,log.length+1,id,body].join(' '))}
  add(1,'open server user item source 0 1 2');
  add(1,'playback-failed read');
  add(1,'retry-begin');
  add(1,'stop-report accepted');
  add(1,'retry-open');
  add(2,'open server user item source 123 1 2');
  const parse=()=>readAssistedDiagnostics(log,31,'1.2.3.0',time);
  assert.ok(parse());
  const result=playbackTransitions(log);
  assert.deepEqual(result.map(e=>e.event),['open','playback-failed','retry-begin','stop-report','retry-open','open']);
  assert.equal(result[1].category,'read');
  assert.equal(result.at(-1).open,2);
  log[3]=log[3].replace('failed read','failed private-url');
  assert.equal(parse(),undefined);
  assert.doesNotMatch(JSON.stringify(playbackTransitions(log)),/private-url/);
});

test('display feedback cannot be borrowed from another time, phase, open or capture',()=>{
  const lines=[];
  const add=(t,s,id=1)=>lines.push([t,31,nonce,lines.length+1,id,s].join(' '));
  const feedback='presentation 5 1 36 33 32 32 31 59.940 8.500 9.250 40.000 -112.000';
  const clocks=t=>{
    add(t,'metrics 12 48000 9050000');
    add(t,'quality 10000000 0 0 10 0 40 42 0 0 Playing');
  };
  add(10,'open');
  add(10,'output-mode 59.940');
  add(20,feedback);
  add(20,'av-offset 1000000');
  clocks(20);
  add(30,'seek-complete');
  add(39,feedback);
  clocks(40);
  add(50,feedback,2);
  clocks(50);
  add(60,feedback);
  add(60,'memory 123 456');
  clocks(60);
  add(70,feedback);
  add(70,'paused');
  add(70,'resume');
  clocks(70);
  const [first,second,third]=syncWindows(lines);
  assert.equal(first.medianMs,-95);
  assert.equal(first.residualMs,5);
  assert.equal(first.modeRefreshHz,59.94);
  assert.equal(first.presentation.outputLeadMs,-112);
  assert.equal(first.presentation.residualMs,-12);
  assert.equal(second.presentation,undefined);
  assert.equal(third.presentation,undefined);
});

test('manual delay stays separate from raw clocks and applies only to its adjacent sample',()=>{
  const lines=[];
  const add=(t,v)=>lines.push(t+' 31 '+nonce+' '+(lines.length+1)+' 1 '+v);
  add(10,'open');
  const sample=(t,audio,delay)=>{
    if(delay) add(t,'av-offset '+delay);
    add(t,'metrics 12 48000 '+audio);
    add(t,'quality 10000000 0 0 10 0 40 42 0 0 Playing');
  };
  sample(20,8800000,1250000);
  sample(30,10350000,-300000);
  sample(40,9500000,800000);
  add(45,'av-offset 1100000');
  add(50,'seek-complete');
  sample(60,10200000,0);
  const [first,next]=syncWindows(lines);
  assert.equal(first.medianMs,-50);
  assert.equal(first.appliedDelayMs,80);
  assert.equal(first.residualMs,5);
  assert.equal(next.medianMs,20);
  assert.equal(next.residualMs,undefined);
});

test('Xbox distinguishes sustained lead from short offsets on either side of a seek',()=>{
  const start=time-12000;
  const lines=rows.map(line=>line.replace(String(time),String(start)));
  const add=(delta,event)=>lines.push([start+delta,31,nonce,lines.length+1,1,event].join(' '));
  const play=(from,count,lead)=>{
    for(let i=0;i<count;i++){
      const t=from+500*i;
      add(t,'metrics '+(i+1)*12+' '+(i+1)*24000+' '+(t+lead)*10000);
      add(t,'quality '+t*10000+' 0 0 10 0 40 42 0 0 Playing');
    }
  };
  add(0,'open hidden hidden hidden hidden 0 -1 -1');
  add(1,'stream hevc 3840x1636 23.976 range=Hdr10 primaries=bt2020 transfer=smpte2084 dv=True profile=8 compatibility=1 hdr10base=True');
  play(500,6,119);
  add(3050,'seek-start 31000000');
  add(3060,'seek-complete');
  play(3100,6,119);
  add(5630,'paused 56000000');
  add(5800,'resume 56000000');
  play(6000,12,63);
  add(11700,'returned');
  assert.ok(readAssistedDiagnostics(lines,31,'1.2.3.0',start));
  assert.deepEqual(syncWindows(lines).map(w=>w.sustained),[
    undefined,undefined,{samples:12,spanMs:5500,medianMs:63}
  ]);
});

test('optional clock observations pair only live samples and split across seeks and pauses',()=>{
  const lines=[...rows];
  const add=(delta,event,id=1)=>lines.push([time+delta,31,nonce,lines.length+1,id,event].join(' '));
  const quality='quality 10000000 0 0 10 0 40 42 0 0 Playing';
  add(0,'open hidden hidden hidden hidden 0 -1 -1');
  add(5,'metrics 2 20 11200000');
  add(5,quality);
  add(95,'metrics 4 40 11100000');
  add(95,quality);
  add(110,'metrics 4 40 19900000');
  add(111,quality); // different capture times
  add(115,'metrics 5 50 19900000');
  add(115,quality,2);
  add(120,'seek-start 5000000');
  add(121,'metrics 5 50 19900000');
  add(121,quality);
  add(130,'seek-complete');
  add(140,'metrics 0 0 0');
  add(140,quality);
  add(150,'metrics 6 60 9800000');
  add(150,quality);
  add(155,'paused 10000000');
  add(160,'resume 10000000');
  add(170,'metrics 6 70 11200000');
  add(170,quality.replace('Playing','Paused'));
  add(200,'metrics 8 80 10000000');
  add(200,quality);
  add(210,'returned');
  const windows=syncWindows(lines);
  assert.deepEqual(windows.map(w=>w.clock),[false,null,null].map(coherent=>
    ({coverage:'unknown-rate',coherent,level:'unknown'})));
  for(const w of windows) assert.equal(w.displayEvidence.sync.state,'unverified');
  assert.deepEqual(windows.map(({clock,displayEvidence,...window})=>window),[
    {phase:'open',samples:2,spanMs:90,minMs:110,medianMs:115,maxMs:120},
    {phase:'seek-complete',samples:1,spanMs:0,minMs:-20,medianMs:-20,maxMs:-20},
    {phase:'resume',samples:1,spanMs:0,minMs:0,medianMs:0,maxMs:0}
  ]);
  const summarize=input=>spawnSync(process.execPath,['summarize-xbox.mjs','diagnostics-31.log','1.2.3.0',
    String(time),'sync'],{cwd,encoding:'utf8',windowsHide:true,input:input.join('\n')+'\n'});
  const result=summarize(lines);
  assert.equal(result.status,0,result.stderr);
  assert.doesNotMatch(result.stdout,/hidden|a{32}|11200000/);
  assert.deepEqual(JSON.parse(result.stdout).sync,syncWindows(lines));
  add(260,'system-suspending',0);
  const rejected=summarize(lines);
  assert.equal(rejected.status,2);
  assert.equal(rejected.stdout,'');
});

test('short or gapped samples do not clear sync, and intentional delays have a separate result',()=>{
  const analyze=(offset,delay=0,times=Array.from({length:10},(_,i)=>500*(i+1)))=>{
    const log=[];
    const add=(t,value)=>log.push([t,31,nonce,log.length+1,1,value].join(' '));
    add(1,'open');
    add(2,'stream hevc 3840x1636 23.976');
    for(const t of times) {
      if(delay) add(t,'av-offset '+delay*10000);
      add(t,'metrics '+t+' 48000 '+(t+offset)*10000);
      add(t,'quality '+t*10000+' 0 0 10 0 40 42 0 0 Playing');
    }
    return syncWindows(log)[0];
  };
  assert.equal(analyze(10).clock.level,'clear');
  assert.equal(analyze(100).clock.level,'warning');
  assert.equal(analyze(-101).clock.level,'severe');
  const intended=analyze(-125,125);
  assert.equal(intended.sustained.medianMs,-125);
  assert.equal(intended.adjustedClock.level,'clear');
  assert.equal(analyze(35,125).adjustedClock.level,'severe');
  const short=analyze(10,0,[500,1000,1500,2000,2500,3000,3500,4000]);
  assert.equal(short.clock.coverage,'short');
  assert.equal(short.clock.level,'unknown');
  const hole=analyze(120,0,[500,1000,1500,2000,4000,4500,5000,5500,6000]);
  assert.deepEqual(hole.clock,{coverage:'gapped',coherent:true,level:'unknown'});
});

test('version and route recovery delimit samples and a delayed stop receipt is not an exit',()=>{
  const log=[];
  const add=(t,event,id=1)=>log.push([t,31,nonce,log.length+1,id,event].join(' '));
  const sample=t=>{
    add(t,'metrics '+t+' 48000 '+(t+130)*10000);
    add(t,'quality '+t*10000+' 0 0 10 0 40 42 0 0 Playing');
  };
  add(0,'open');
  add(5,'stream hevc 3840x1636 23.976');
  for(let i=1;i<=4;++i) sample(i*500);
  add(2050,'version-switch');
  sample(2200);
  add(2300,'version-restore');
  for(let i=5;i<=8;++i) sample(i*500);
  add(4050,'route-check hidden',2);
  add(4100,'route-rollback',2);
  add(4200,'metrics 4200 48000 12000000',2);
  add(4200,'quality 10000000 0 0 10 0 40 42 0 0 Playing',2);
  sample(4500);
  add(4550,'stop-continued 2');
  sample(5000);
  add(5200,'version-restore');
  const windows=syncWindows(log);
  assert.deepEqual(windows.map(w=>[w.phase,w.samples]),[['open',4],['version-restore',4],['route-rollback',2]]);
  assert.ok(windows.every(w=>!w.sustained && w.clock.coverage==='short'));
  assert.equal(playbackTransitions(log).find(e=>e.event==='stop-continued').nextOpen,2);
  assert.ok(playbackTransitions(log).some(e=>e.event==='route-rollback'));
});

function mockLayout(t) {
  const layout=mkdtempSync(join(tmpdir(),'Noira-Xbox-'));
  t.after(()=>rmSync(layout,{recursive:true,force:true}));
  writeFileSync(join(layout,'AppxManifest.xml'),'<Package><Identity Name="NoiraPlayer.App" Publisher="CN=NoiraPlayer" Version="1.2.3.0" ProcessorArchitecture="x64"/><Dependencies><TargetDeviceFamily Name="Windows.Universal" MinVersion="10.0" MaxVersionTested="10.0"/></Dependencies><Applications><Application EntryPoint="NoiraPlayer.App.App" Executable="NoiraPlayer.App.exe"/></Applications></Package>');
  return layout;
}

test('mock Device Portal uses GET only and cannot return a pass', {skip:process.platform!=='win32'}, t=>{
  const layout=mockLayout(t);
  const mock=String.raw`
  function Invoke-WebRequest {
    param($Uri,$Headers,$Method,$TimeoutSec,$MaximumRedirection,[switch]$SkipCertificateCheck)
    if ($Method -ne 'Get' -or $MaximumRedirection -ne 0 -or !$Headers.Authorization) { throw 'Read-only required' }
    $fullName="NoiraPlayer.App_$($env:MOCK_VERSION)_x64__hkwzw7pzpr4z0"
    $data = if ($Uri.EndsWith('/packages')) {
      @{InstalledPackages=@(@{PackageFullName=$fullName;RegisteredUsers=@('fixture')})} | ConvertTo-Json -Depth 4
    } elseif ($Uri.Contains('/files?')) {
      '{"Items":[{"Name":"diagnostics-31.log"}]}'
    } elseif ($Uri.EndsWith('filename=diagnostics-31.log')) {
      return @{StatusCode=200;Content=[Text.Encoding]::UTF8.GetBytes($env:MOCK_ROWS)}
    } else { throw 'Unexpected route' }
    @{StatusCode=200;Content=$data}
  }
  $cred=[pscredential]::new('fixture',(ConvertTo-SecureString 'sentinel' -AsPlainText -Force))
  & ./Get-XboxEvidence.ps1 -Console 192.168.1.7 -Credential $cred -LayoutDirectory $env:MOCK_DIR -Since ([DateTimeOffset]::UtcNow.AddMinutes(-5))
  exit $LASTEXITCODE`;
  for(const version of ['1.2.3.0','1.2.4.0']){
    const result=spawnSync('pwsh.exe',['-NoProfile','-Command',mock],{cwd,encoding:'utf8',windowsHide:true,
      env:{...process.env,MOCK_DIR:layout,MOCK_VERSION:version,MOCK_ROWS:rows.join('\n')+'\n'}});
    assert.equal(result.status,2,result.stderr);
    assert.doesNotMatch(result.stdout+result.stderr,/hidden|sentinel|192\.168|a{32}/);
    const report=JSON.parse(result.stdout);
    assert.equal(report.status,'unverified');
    assert.equal(report.input,'assisted');
    assert.equal(Object.hasOwn(report,'sync'),false);
    assert.equal(report.packageIdentityMatched,version==='1.2.3.0',report.reason);
    assert.deepEqual(report.counts,version==='1.2.3.0'?{launch:1,session:1}:null,report.reason);
  }
  // Go through PowerShell serialization too. A shallow JSON depth turns
  // nested display observations into strings and corrupts the summary.
  const start=time-12000;
  const log=rows.map(r=>r.replace(/^\d+ /,start+' '));
  const push=(body,ms=0)=>log.push([start+ms,31,nonce,log.length+1,1,body].join(' '));
  push('open server user item source 0 1 -1');
  push('output-mode 59.940');
  push('stream hevc 3840x2160 23.976 range=Sdr primaries=bt709 transfer=bt709 dv=False profile=0 compatibility=0 hdr10base=False');
  for(let i=0;i<=8;i++) {
    const n=100+i*12, ticks=1e7+i*5e6;
    push('cadence '+[1,n,n-2,n-3,n-5,i,1,0,n-2,1,0,48+i*6,49+i*6,0].join(' '),i*500);
    push('presentation '+[1,1,n,n-1,n-2,32,32,59.94,9,11,40,-102].join(' '),i*500);
    push('metrics '+[n,n*1600,ticks].join(' '),i*500);
    push('quality '+ticks+' 0 0 1 0 41.6 41.6 0 0 Playing',i*500);
  }
  // A new presentation generation can start well before its first
  // audio estimate. Exercise the deepest valid collector output.
  for(let i=9;i<=22;i++) {
    const n=100+i*12, ticks=1e7+i*5e6, estimated=Math.max(0,(i-13)*12);
    push('presentation '+[2,1,n,n-1,estimated,32,Math.min(estimated,32),59.94,9,11,
      estimated?40:0,estimated?125:0].join(' '),i*500);
    push('metrics '+[n,n*1600,ticks].join(' '),i*500);
    push('quality '+ticks+' 0 0 1 0 41.6 41.6 0 0 Playing',i*500);
  }
  const result=spawnSync('pwsh.exe',['-NoProfile','-Command',mock.replace('-LayoutDirectory','-IncludeSync -LayoutDirectory')],
    {cwd,encoding:'utf8',windowsHide:true,env:{...process.env,MOCK_DIR:layout,MOCK_VERSION:'1.2.3.0',
      MOCK_ROWS:log.join('\n')+'\n'}});
  assert.equal(result.status,2,result.stderr);
  assert.doesNotMatch(result.stdout+result.stderr,/hidden|sentinel|192\.168|a{32}/);
  const report=JSON.parse(result.stdout);
  assert.equal(report.status,'unverified');
  assert.ok(report.sync?.length,report.reason);
  const [first,second]=report.sync[0].displayEvidence.windows;
  assert.equal(first.cadence.holds.checked,96);
  assert.equal(first.sync.sustained.lagMs,-102);
  assert.equal(second.sync.windows[0].sustained.leadMs,125);
});

test('paired connection persists privately and cannot be redirected by partial overrides',
  {skip:process.platform!=='win32'}, t=>{
  const layout=mockLayout(t);
  const mock=String.raw`
$ErrorActionPreference='Stop'
# All file paths and networking in this test are synthetic.
$fixture=$env:MOCK_DIR
if(!$fixture -or !(Test-Path $fixture)){throw 'Temporary directory required'}
function git {
    if($args -contains 'rev-parse'){ Join-Path $fixture '.git' }
    elseif(!($args -contains 'check-ignore')){ throw 'Unexpected Git command' }
    $global:LASTEXITCODE=0
}
. ./XboxPortal.ps1
if ((Get-NoiraXboxSettingsPath) -ne (Join-Path $fixture '.private/xbox-qa.json')){throw 'Fixture isolation failed'}
Add-Type -TypeDefinition @"
using System;
using System.Net;
namespace NoiraQa {
 public static class Portal {
    public static bool Accept=true;
    public static string Fingerprint(string host,int port) {return new string('F',64);}
    public static string Get(string host,int port,string pin, NetworkCredential login,string path) {
      if(!Accept || host!="192.168.1.7" || port!=12443 || login.UserName!="private-user" ||
        login.Password!="private-password" || pin!=new string('F',64)) throw new Exception("private-response");
      if(path.EndsWith("/packages")) return "{\"InstalledPackages\":[{\"PackageFullName\":\"NoiraPlayer.App_1.2.3.0_x64__hkwzw7pzpr4z0\",\"RegisteredUsers\":[\"fixture\"]}]}";
      if(path.Contains("/files?")) return "{\"Items\":[{\"Name\":\"diagnostics-31.log\"}]}";
      if(path.EndsWith("filename=diagnostics-31.log"))return Environment.GetEnvironmentVariable("MOCK_ROWS");
      throw new Exception("Unexpected GET");
    }
 }
}
"@
$cred=[pscredential]::new('private-user',(ConvertTo-SecureString 'private-password' -AsPlainText -Force))
$set=@{Console='192.168.1.7';Port=12443;Credential=$cred;TrustDevelopmentConsole=$true}
& ./Set-XboxPortal.ps1 @set *> $null
$path=Join-Path $fixture '.private/xbox-qa.json'
$protected = Get-Content -LiteralPath $path -Raw
if($protected -match '192\.168|private-|12443|F{64}'){ throw 'Unprotected profile' }
[NoiraQa.Portal]::Accept=$false
try { & ./Set-XboxPortal.ps1 @set *> $null; throw 'Re-pair should fail' }
catch { if($_.Exception.Message -notlike 'Xbox connection failed*'){ throw 'Re-pair failed unsafely' } }
[NoiraQa.Portal]::Accept=$true
if((Get-Content -LiteralPath $path -Raw) -cne $protected){ throw 'Failed setup replaced settings' }
$evidence=@{LayoutDirectory=$fixture;Since=[DateTimeOffset]::UtcNow.AddMinutes(-10)}
foreach($only in @(@{Console=$set.Console},@{Port=$set.Port},@{Credential=$cred},@{TrustDevelopmentConsole=$true})){
    $incomplete=(& ./Get-XboxEvidence.ps1 @evidence @only)|ConvertFrom-Json
    if($incomplete.reason -ne 'invalid-console-or-window'){ throw 'Mixed credentials' }
}
& ./Get-XboxEvidence.ps1 @evidence -IncludeSync
exit $LASTEXITCODE`;
  const result=spawnSync('pwsh.exe',['-NoProfile','-NonInteractive','-Command',mock],{
    cwd,encoding:'utf8',windowsHide:true,env:{...process.env,MOCK_DIR:layout,MOCK_ROWS:rows.join('\n')+'\n'}
  });
  assert.equal(result.status,2,result.stderr);
  assert.doesNotMatch(result.stdout+result.stderr,/private-|192\.168|hidden|a{32}/);
  const report=JSON.parse(result.stdout);
  assert.equal(report.status,'unverified');
  assert.equal(report.packageIdentityMatched,true,report.reason);
  assert.deepEqual(report.counts,{launch:1,session:1});
  assert.deepEqual(report.sync,[]);
});
