import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { readFileSync, readdirSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';

export const digest = data => createHash('sha256').update(data).digest('hex').toUpperCase();
export function targetId(target,qa) {
  if(!target?.itemId || !target?.sourceId) throw Error('Missing pinned identity');
  if(!qa?.serverUrl || !qa.username) throw Error('Missing QA identity');
  // Bind evidence to the configured account and primary line without storing credentials.
  return digest(JSON.stringify(['qa',qa.serverUrl,qa.username,target.itemId,target.sourceId]));
}
export function matchesWeb(outDir,files) {
  const built=readdirSync(outDir,{recursive:true,withFileTypes:true}).filter(e=>e.isFile())
    .map(e=>join(e.parentPath,e.name)).map(file=>['WebCode/'+file.slice(outDir.length+1).replaceAll('\\','/'),digest(readFileSync(file))]);
  return built.length>0 && JSON.stringify(built.sort())===JSON.stringify(files.filter(([name])=>name.startsWith('WebCode/')).sort());
}
export function packageFiles(layout) {
  const web=join(layout,'WebCode');
  const names=readdirSync(web,{recursive:true,withFileTypes:true}).filter(e=>e.isFile())
    .map(e=>join(e.parentPath,e.name)).sort((a,b)=>a.localeCompare(b,'en',{sensitivity:'base'}));
  if (!names.length) throw Error('Missing WebCode');
  const binaries=readdirSync(layout).filter(name=>/\.(dll|winmd)$|^resources\.pri$/i.test(name)).sort();
  if(!binaries.includes('NoiraPlayer.Native.dll')||!binaries.includes('resources.pri')) throw Error('Incomplete Release layout');
  return [join(layout,'NoiraPlayer.App.exe'),...binaries.map(name=>join(layout,name)),...names].map(file=>
    [file.slice(layout.length+1).replaceAll('\\','/'),digest(readFileSync(file))]);
}

// Only the standard x64 DV5 Release publish can issue this local receipt.
// Keep it beside the build, never in the installed or submitted package.
const receiptFile=root=>join(root,'src/NoiraPlayer.App/bin/Dv5/x64/Release/publish-inputs.json');
export function releaseSource(root) {
  const files=execFileSync('git',['ls-files','-z','-co','--exclude-standard','--',
    'src/NoiraPlayer.App','src/NoiraPlayer.Native','src/NoiraPlayer.Core','contracts',
    'Directory.Build.*','Directory.Packages.props','global.json','tools/Build-NoiraModernUwp.ps1',
    'tools/NoiraModernToolchain.ps1'],{cwd:root,encoding:'utf8',windowsHide:true})
    .split('\0').filter(f=>f&&!f.endsWith('.md')&&existsSync(join(root,f))).sort();
  if(!files.some(f=>f.endsWith('.csproj'))||!files.some(f=>f.endsWith('.vcxproj'))) throw Error('Missing Release inputs');
  return digest(JSON.stringify(files.map(f=>[f,digest(readFileSync(join(root,f)))])));
}

function releaseOutputs(root,source) {
  const dll=join(root,'src/NoiraPlayer.Native/x64/Release/NoiraPlayer.Native/Dv5/NoiraPlayer.Native.dll');
  const app=join(root,'src/NoiraPlayer.App/bin/Dv5/x64/Release');
  const outputs=readdirSync(app,{recursive:true}).filter(p=>
    /[\\/]win-x64[\\/]native[\\/]NoiraPlayer\.App\.exe$/i.test(p));
  if(outputs.length!==1) throw Error('Ambiguous Release output');
  return {source,app:digest(readFileSync(join(app,outputs[0]))),native:digest(readFileSync(dll))};
}
export function recordPublish(root,before) {
  if(!before||before!==releaseSource(root)) throw Error('Release inputs changed during publish');
  writeFileSync(receiptFile(root),JSON.stringify(releaseOutputs(root,before)));
}
export function verifyRelease(root,files) {
  try {
    const receipt=JSON.parse(readFileSync(receiptFile(root),'utf8'));
    const hashes=new Map(files);
    return receipt.app===hashes.get('NoiraPlayer.App.exe')&&receipt.native===hashes.get('NoiraPlayer.Native.dll')&&
      JSON.stringify(receipt)===JSON.stringify(releaseOutputs(root,releaseSource(root)));
  } catch { return false; }
}
