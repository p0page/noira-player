import {execFileSync} from 'node:child_process';
import {existsSync,lstatSync,readFileSync,readdirSync} from 'node:fs';
import {join} from 'node:path';

// Scan the actual worktree and emitted Web assets locally. Never report paths,
// matched values or excerpts. The account is provided by the same QA selection.
export function scanPrivate(root,account,bundle) {
  const gap=reason=>({status:'unverified',reason});
  if(!account) return gap('missing-qa-config');
  try {
    const patterns=[account.username,account.password,...account.lines.values()].flatMap(value=>
      [Buffer.from(value),Buffer.from(value,'utf16le'),Buffer.from(value,'utf16le').swap16()]);
    const git=(...args)=>execFileSync('git',args,{cwd:root,windowsHide:true,stdio:'pipe',maxBuffer:64*1024*1024});
    const names=(...args)=>git(...args).toString('utf8').split('\0').filter(Boolean);
    const tracked=names('ls-files','-z','--cached');
    const qa=names('ls-files','-z','--others','--exclude-standard','--','docs/qa');
    if(!tracked.length||!patterns.length) return gap('empty-inventory');
    let checked=0,findings=0;
    const scan=(dir,file)=>{
      const path=join(dir,file);
      const name=Buffer.from(file);
      if(patterns.some(p=>name.includes(p))) { findings++; return; }
      if(!lstatSync(path).isFile()) throw Error();
      const bytes=readFileSync(path);
      if(patterns.some(p=>bytes.includes(p))) findings++;
      checked++;
    };
    for(const file of [...tracked,...qa]) scan(root,file);
    // A cleaned-up working copy can still have the previous value staged.
    for(const file of names('diff','--name-only','-z','--diff-filter=M')) {
      const staged=git('cat-file','blob',':'+file);
      if(patterns.some(p=>staged.includes(p))) findings++;
      checked++;
    }
    for(const dir of new Set([join(root,'src/NoiraPlayer.Web/dist'),bundle])) {
      if(!dir||!existsSync(dir)) continue;
      for(const entry of readdirSync(dir,{recursive:true,withFileTypes:true})) {
        if(entry.isFile()) scan(entry.parentPath,entry.name);
      }
    }
    return {status:findings?'fail':'pass',environment:'offline',validated:!findings,checked,findings};
  } catch { return gap('scan-incomplete'); }
}
