import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

export const digest = data => createHash('sha256').update(data).digest('hex').toUpperCase();
export function targetId(target) {
  if(!target?.itemId || !target?.sourceId) throw Error('Missing pinned identity');
  return digest(JSON.stringify([target.itemId,target.sourceId]));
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
  return [join(layout,'NoiraPlayer.App.exe'),join(layout,'NoiraPlayer.Native.dll'),...names].map(file=>
    [file.slice(layout.length+1).replaceAll('\\','/'),digest(readFileSync(file))]);
}

export function checkAttempt(raw, result, key, value, files) {
  if (!/^[0-9a-f]{32}$/.test(result.run) || raw.run!==result.run ||
      raw[key]!==value || result[key]!==value || !files.length ||
      !Array.isArray(raw.files) || JSON.stringify([...raw.files].sort())!==JSON.stringify([...files].sort()))
    throw Error('Stale or incomplete attempt');
}
