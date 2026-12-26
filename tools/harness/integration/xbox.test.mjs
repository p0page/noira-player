import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { readAssistedDiagnostics } from '../release-evidence.mjs';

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

test('mock Device Portal uses GET only and cannot return a pass', {skip:process.platform!=='win32'}, t=>{
  const layout=mkdtempSync(join(tmpdir(),'Noira-Xbox-'));
  t.after(()=>rmSync(layout,{recursive:true,force:true}));
  writeFileSync(join(layout,'AppxManifest.xml'),'<Package><Identity Name="NoiraPlayer.App" Publisher="CN=NoiraPlayer" Version="1.2.3.0" ProcessorArchitecture="x64"/><Dependencies><TargetDeviceFamily Name="Windows.Universal" MinVersion="10.0" MaxVersionTested="10.0"/></Dependencies><Applications><Application EntryPoint="NoiraPlayer.App.App" Executable="NoiraPlayer.App.exe"/></Applications></Package>');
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
    assert.equal(report.packageIdentityMatched,version==='1.2.3.0',report.reason);
    assert.deepEqual(report.counts,version==='1.2.3.0'?{launch:1,session:1}:null,report.reason);
  }
});
