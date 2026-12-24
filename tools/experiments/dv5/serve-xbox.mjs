import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { execFileSync } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';
import assert from 'node:assert/strict';

const work = process.argv[2];
const {withServer, configPath, lab} = await import(pathToFileURL(join(work,'tools/harness/emby-server.mjs')));
const config = JSON.parse(readFileSync(configPath));
await withServer(config, async ({url,headers})=>{
  const base = new URL(url);
  const api = async (path,body) => {
    const r=await fetch(base.origin+'/emby/'+path,{headers:{...headers,'Content-Type':'application/json'},
      method:body?'POST':'GET',body:body && JSON.stringify(body),redirect:'error',signal:AbortSignal.timeout(10000)});
    if(!r.ok) throw new Error('Emby '+path.split('/')[0]+' HTTP '+r.status);
    const text=await r.text();
    return text ? JSON.parse(text) : null;
  };
  const password = execFileSync('pwsh.exe',['-NoProfile','-Command',
    '$s=Get-Content -Raw viewer.dpapi; [Net.NetworkCredential]::new("",(ConvertTo-SecureString $s.Trim())).Password'],
    {cwd:lab,windowsHide:true,encoding:'utf8'}).trim();
  assert(/^[A-F0-9]{64}$/.test(password));
  const user = (await api('Users')).find(u=>u.Name==='NoiraXbox') ??
    await api('Users/New',{Name:'NoiraXbox',Password:password});
  assert(user.Id && user.Policy?.IsAdministrator===false);
  await api('Users/'+user.Id+'/Password',{Id:user.Id,NewPw:password,CurrentPw:''}).catch(()=>{});
  const viewer = await api('Users/AuthenticateByName',{Username:'NoiraXbox',Pw:password});
  assert(viewer.User?.Id===user.Id && viewer.User.Policy.IsAdministrator===false);
  const id=base.pathname.split('/').at(-2);
  const item=await api('Users/'+user.Id+'/Items/'+id);
  assert(item.Id===id && item.Type==='Movie' && item.MediaSources?.length===1 && item.RunTimeTicks>100e7);
  writeFileSync(join(work,'selection.json'), JSON.stringify({itemId:id,sourceId:item.MediaSources[0].Id,name:item.Name}),{flag:'wx'});
  const plans=join(work,'plans.json');
  if (existsSync(plans)) {
    for(const sample of JSON.parse(readFileSync(plans))){
      const path=join(lab,'media',sample.hash+'.mkv');
      let movie;
      for(let i=0;i<30 && !movie;i++){
        const result=await api('Users/'+user.Id+'/Items?Recursive=true&Fields=Path,MediaSources&IncludeItemTypes=Movie');
        movie=result.Items.find(m=>m.Path?.toLowerCase()===path.toLowerCase());
        if(!movie) await sleep(500);
      }
      if(movie) movie=await api('Users/'+user.Id+'/Items/'+movie.Id);
      // seek-plan verifies the actual clip length with ffprobe before server startup.
      assert(movie?.MediaSources?.length===1 && movie.MediaSources[0].Id,'Missing '+sample.label);
      const pin={itemId:movie.Id,sourceId:movie.MediaSources[0].Id,name:movie.Name,seekTargets:sample.plan.map(p=>p.target)};
      writeFileSync(join(work,sample.label+'.selection.json'),JSON.stringify(pin),{flag:'wx'});
    }
  }
  console.log('Ready for console');
  const end = Date.now()+25*60*1000;
  while(Date.now()<end && !existsSync(join(work,'stop'))) await sleep(500);
});
