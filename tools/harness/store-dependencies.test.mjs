import { test } from 'node:test';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {gzipSync} from 'node:zlib';
import {checkPins,checkArchive,checkLicense} from './ffmpeg-sources.mjs';
import {digest} from './identity.mjs';
import {gate} from './policy.mjs';

test('source input pins reject a substituted submodule, changed text or wrong archive',()=>{
  const entries=JSON.parse(readFileSync(new URL('./ffmpeg-sources.json',import.meta.url),'utf8'));
  const tree={sha:entries[0].commit,truncated:false,
    tree:entries.slice(1).map(e=>({type:'commit',path:e.path,sha:e.commit}))};
  checkPins(tree,entries);
  assert.throws(()=>checkPins({...tree,truncated:true},entries),/incomplete/);
  tree.tree[0].sha='old';
  assert.throws(()=>checkPins(tree,entries),/wrong submodule/);
  assert.equal(checkLicense(Buffer.from('A\n'),Buffer.from('A\r\n')),'line-endings-only');
  assert.throws(()=>checkLicense(Buffer.from('A'),Buffer.from('B')),/mismatch/);
  const entry=entries[0], tar=Buffer.alloc(1024);
  tar.write('52 comment='+entry.commit+'\n',512);
  const pin={...entry,tarSha256:digest(tar).toLowerCase()};
  checkArchive(gzipSync(tar),pin);
  assert.throws(()=>checkArchive(gzipSync(tar),{...pin,commit:entries[1].commit}),/revision/);
  tar[0]++;
  assert.throws(()=>checkArchive(gzipSync(tar),pin),/unrecognized/);
});

test('upstream inputs cannot cover another MSIX or stand in for submission',()=>{
  const row={case:'store-upstream-inputs',run:'r',build:'b',msix:'b',scope:'upstream-inputs-only',
    status:'pass',sha256:'A'.repeat(64),bundleSha256:'F'.repeat(64),sources:11,binaries:7,licenses:8,evidence:true};
  const assess=(change,cases=[row.case])=>gate({cases},[{...row,...change}],'b','r').status;
  assert.equal(assess({}),'pass');
  for(const change of [{sources:10},{licenses:7},{msix:'other'},{sha256:''},{bundleSha256:''}]) assert.equal(assess(change),'unverified');
  assert.equal(assess({},[row.case,'store-submission']),'unverified');
});

test('unpacked dependency check rejects omitted, substituted and undeclared files', () => {
  const result=execFileSync('pwsh.exe',['-NoProfile','-NonInteractive','-Command',String.raw`
    $ErrorActionPreference = 'Stop'
    . ./tools/harness/StoreDependencies.ps1
    $fixture = New-Item -ItemType Directory -Path (Join-Path ([IO.Path]::GetTempPath()) ('noira-deps-' + [guid]::NewGuid().ToString('N')))
    $expected = [pscustomobject]@{ Notices=@{}; Binaries=@{}; Versions=@{} }
    $entry = [pscustomobject]@{ Relative='sample.dll'; Hash=(Get-FileHash -LiteralPath LICENSE).Hash }
    function Probe {
        try {
            $result = Test-NoiraStoreDependencies $fixture.FullName $expected @($entry)
            if ($result.files['sample.dll'] -eq $entry.Hash) { return 'match' }
        } catch [System.Management.Automation.ItemNotFoundException] { return 'missing' }
        catch {
            if ($_.Exception.Message -like 'Mismatched package dependency:*') { return 'changed' }
            if ($_.Exception.Message -like 'Unreviewed package file:*') { return 'extra' }
            throw
        }
    }
    $sample = Join-Path $fixture.FullName 'sample.dll'
    $other = Join-Path $fixture.FullName 'other.dll'
    try {
        Probe
        Copy-Item -LiteralPath NOTICE.md -Destination $sample
        Probe
        Copy-Item -LiteralPath LICENSE -Destination $sample -Force
        Probe
        Copy-Item -LiteralPath LICENSE -Destination $other
        Probe
    } finally {
        Remove-Item -LiteralPath $sample,$other -ErrorAction SilentlyContinue
        Remove-Item -LiteralPath $fixture.FullName
    }
  `],{cwd:fileURLToPath(new URL('../../',import.meta.url)),encoding:'utf8'});
  assert.deepEqual(result.trim().split(/\s+/),['missing','changed','match','extra']);
});
