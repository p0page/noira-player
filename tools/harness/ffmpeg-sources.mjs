import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { digest } from './identity.mjs';

const readJson=path=>JSON.parse(readFileSync(path,'utf8').replace(/^\uFEFF/,''));
const tar=(args,input)=>execFileSync('tar.exe',args,{input,maxBuffer:64*1024*1024,windowsHide:true});
const member=(path,name)=>tar(['-xOf',path,name]);
const check=(condition,label)=>{ if(!condition) throw Error('Source review: '+label); };
const hash=data=>digest(data).toLowerCase();
const packageHash='eb6c4b87df76916663d975f3ff78c64b4764c8c9a4ab4089b63470730a24d1f1';
const packageName='FFmpegInteropX.UWP.FFmpeg';

// Compare bytes after line ending conversion only. Do not discard changed text.
export function checkLicense(source,shipped,name) {
  if(source.equals(shipped)) return 'identical';
  const normalized=data=>data.toString('latin1').replaceAll('\r\n','\n');
  check(normalized(source)===normalized(shipped),'license mismatch: '+name);
  return 'line-endings-only';
}

export function checkArchive(data,entry) {
  const tarData=gunzipSync(data,{maxOutputLength:256*1024*1024});
  check(hash(tarData)===entry.tarSha256,'unrecognized source archive: '+entry.repo);
  check(tarData.subarray(512,576).toString().startsWith('52 comment='+entry.commit+'\n'),
    'wrong archive revision: '+entry.repo);
}

export function checkPins(tree,entries) {
  check(tree.sha===entries[0]?.commit && tree.truncated===false && entries.length===11 &&
    entries.filter(e=>e.license).length===8 && new Set(entries.filter(e=>e.license).map(e=>e.notice)).size===8 &&
    new Set(entries.map(e=>e.path)).size===11,
    'incomplete source inventory');
  for(const entry of entries.slice(1)) {
    check(tree.tree.some(item=>item.type==='commit' && item.path===entry.path &&
      item.sha===entry.commit),'wrong submodule: '+entry.path);
  }
}

async function get(url,limit) {
  const response=await fetch(url,{redirect:'error',signal:AbortSignal.timeout(90000)});
  check(response.ok,'HTTP '+response.status+' for '+url);
  const chunks=[];
  let total=0;
  for await(const chunk of response.body) {
    total+=chunk.length;
    check(total<=limit,'response too large: '+url);
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

export async function reviewSources(root,receipt,allowDownload=false) {
  const entries=readJson(new URL('./ffmpeg-sources.json',import.meta.url));
  const build=entries[0], ffmpeg=entries.find(e=>e.path==='Libs/ffmpeg');
  const folder=join(root,'artifacts','store','upstream',build.commit);
  mkdirSync(folder,{recursive:true});
  const pkg=join(root,'src','NoiraPlayer.Native','packages',packageName+'.8.1.2',packageName+'.8.1.2.nupkg');
  check(hash(readFileSync(pkg))===packageHash,'unexpected NuGet archive');
  const nuspec=member(pkg,packageName+'.nuspec').toString();
  check(nuspec.includes('commit="'+ffmpeg.commit+'"'),'NuGet revision mismatch');
  const archive=receipt.package;
  check(digest(readFileSync(archive))===receipt.sha256,'wrong MSIX');
  const names=tar(['-tf',pkg]).toString().split(/\r?\n/).filter(name=>/^runtimes\/win-x64\/native\/[^/]+\.dll$/i.test(name));
  check(names.length===7,'expected seven DLLs');
  const notice=member(archive,'Licenses/NOTICE.md').toString();
  const config=notice.split(/\r?\n/).find(line=>line.startsWith('--toolchain=msvc '));
  check(config && !/--enable-(gpl|nonfree|version3)/.test(config),'unexpected configure flags');
  const binaries={};
  for(const name of names) {
    const file=name.split('/').at(-1);
    const dll=member(archive,file);
    check(dll.equals(member(pkg,name)) && dll.includes(config+'\0'),'unexpected DLL or configuration: '+file);
    binaries[file]=digest(dll);
  }

  const treePath=join(folder,'tree.json');
  const cached=existsSync(treePath);
  if(!allowDownload && (!cached || entries.some(e=>!existsSync(join(folder,e.repo.split('/')[1]+'-'+e.commit+'.tar.gz')))))
    return {status:'unverified',reason:'source-cache-missing',retry:'--store --fetch-sources'};
  const tree=cached?readJson(treePath):JSON.parse(await get(
    'https://api.github.com/repos/'+build.repo+'/git/trees/'+build.commit+'?recursive=1',8*1024*1024));
  checkPins(tree,entries);
  if(!cached) writeFileSync(treePath,JSON.stringify(tree),{flag:'wx'});
  const sources=[];
  for(const entry of entries) {
    const name=entry.repo.split('/')[1]+'-'+entry.commit;
    const file=name+'.tar.gz';
    const path=join(folder,file);
    const url='https://codeload.github.com/'+entry.repo+'/tar.gz/'+entry.commit;
    const saved=existsSync(path);
    const data=saved?readFileSync(path):await get(url,48*1024*1024);
    checkArchive(data,entry);
    if(!saved) writeFileSync(path,data,{flag:'wx'});
    const sourceFile=relative=>tar(['-xOf','-',name+'/'+relative],data);
    let licenseMatch;
    if(entry.license) {
      if(entry.path==='Libs/libiconv') {
        const groups=sourceFile('SMP/libiconv.vcxproj').toString().split('<ItemDefinitionGroup ');
        const release=groups.find(s=>s.split('>')[0].includes("'ReleaseWinRT|x64'"));
        check(release?.split('</ItemDefinitionGroup>')[0].includes('copy ..\\COPYING.LIB $(OutDir)\\licenses\\iconv.txt'),
          'wrong ReleaseWinRT iconv license');
      }
      licenseMatch=checkLicense(sourceFile(entry.license),member(archive,'Licenses/FFmpeg/'+entry.notice),entry.notice);
    } else if(entry===build) {
      for(const key of ['Build-FFmpeg.ps1','Build/FFmpegConfig.sh','Build/FFmpegInteropX.UWP.FFmpeg.nuspec'])
        check(sourceFile(key).length>0,'missing build file: '+key);
    }
    sources.push({...entry,file,url,sha256:digest(data),licenseMatch});
  }
  const evidence={status:'upstream-inputs-only',publisherPatches:'unverified',publicSourceUrl:'unverified',
    msix:receipt.sha256,nugetSha256:packageHash,binaries,config,sources};
  const manifest=join(folder,receipt.sha256+'.json');
  if(existsSync(manifest)) check(JSON.stringify(readJson(manifest))===JSON.stringify(evidence),'changed review');
  else writeFileSync(manifest,JSON.stringify(evidence,null,2)+'\n',{flag:'wx'});
  const bundle=join(folder,receipt.sha256+'-review.tar');
  const files=['tree.json',receipt.sha256+'.json',...sources.map(s=>s.file)];
  if(!existsSync(bundle)) {
    const output=tar(['-cf','-','-C',folder,...files]);
    writeFileSync(bundle,output,{flag:'wx'});
  }
  check(tar(['-tf',bundle]).toString().trim().split(/\r?\n/).join('\n')===files.join('\n'),'unexpected bundle contents');
  for(const file of files) check(member(bundle,file).equals(readFileSync(join(folder,file))),'bundle mismatch: '+file);
  return {status:'pass',scope:evidence.status,manifest,sha256:digest(readFileSync(manifest)),
    bundle,bundleSha256:digest(readFileSync(bundle)),sources:sources.length,binaries:names.length,
    licenses:sources.filter(x=>x.licenseMatch).length,msix:receipt.sha256};
}
