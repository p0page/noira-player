// Local handoff only. Never sign, elevate, install, upload, or call Partner Center.
import {execFileSync,spawnSync} from 'node:child_process';
import {existsSync,readFileSync,writeFileSync,mkdirSync} from 'node:fs';
import {join,dirname,basename} from 'node:path';
import {fileURLToPath} from 'node:url';
import {packageVersion,releaseSummary} from './harness/store-release.mjs';
import {digest} from './harness/identity.mjs';

const root=fileURLToPath(new URL('../',import.meta.url));
const run=(exe,...args)=>execFileSync(exe,args,{cwd:root,encoding:'utf8',stdio:'inherit'});
const git=(...args)=>execFileSync('git',args,{cwd:root,encoding:'utf8'}).trim();
const json=file=>JSON.parse(readFileSync(file,'utf8').replace(/^\uFEFF/,''));
const version=packageVersion(process.argv[2]);
if(process.argv.length!==3) throw Error('Usage: node tools/prepare-store.mjs 1.0.1');
const identity=join(root,'.private','store-identity.json');
if(!existsSync(identity)) throw Error('Configure the Partner Center identity once. See docs/store/README.md.');
const before=digest(readFileSync(identity));
const head=git('rev-parse','HEAD');
function checkSource(){
  if(git('status','--porcelain') || git('rev-parse','HEAD')!==head || digest(readFileSync(identity))!==before)
    throw Error('A clean, stable commit and unchanged private identity are required for a matching source archive.');
}
checkSource();
run('pwsh.exe','-NoProfile','-File','tools/Test-NoiraStoreIdentity.ps1');
run(process.execPath,'tools/contracts/run.mjs','check','--web');
run(process.execPath,'--test','tools/contracts/guard.test.mjs','tools/harness/store-release.test.mjs');
const task=spawnSync(process.execPath,['tools/harness/run.mjs','--store','--partner-identity',
  '--store-version='+version,'--check-pages','--fetch-sources'],{cwd:root,encoding:'utf8',stdio:['ignore','pipe','inherit']});
if(task.error) throw task.error;
const line=task.stdout.trim().split(/\r?\n/).at(-1);
console.log(line);
if(task.status!==2) throw Error('Unexpected Store check result. No review folder created.');
const {run:id}=JSON.parse(line);
if(!/^[a-f0-9-]{36}$/.test(id)) throw Error('Invalid harness run ID');
const report=json(join(root,'artifacts','harness',id+'.json'));
const entry=name=>report.checks.find(c=>c.case===name);
const file=entry('store-package').receipt.package;
if(report.run!==id || basename(file)!=='Noira-'+version+'-x64.msix') throw Error('Wrong build');
const data=readFileSync(file);
const summary=releaseSummary(report,head,version,data);
checkSource();
const output=join(root,'artifacts','store','releases',version,id);
mkdirSync(output,{recursive:true});
const source=join(output,'source.zip');
git('archive','--format=zip','--prefix=noira-player-'+version+'/','-o',source,head);
const upstream=entry('store-upstream-inputs').bundle;
if(digest(readFileSync(upstream))!==summary.upstreamReviewSha256) throw Error('Source input mismatch');
const out=join(output,basename(file));
writeFileSync(out,data,{flag:'wx'});
if(digest(readFileSync(out))!==summary.msix) throw Error('Release copy mismatch');
checkSource();
writeFileSync(join(output,'review.json'),JSON.stringify({...summary,sourceSha256:digest(readFileSync(source)),
  upstream,artwork:join(dirname(file),entry('store-listing').folder)},null,2)+'\n',{flag:'wx'});
console.log('Local review only. Check the last Store version and pending items in review.json. Nothing submitted.');
console.log(out);
