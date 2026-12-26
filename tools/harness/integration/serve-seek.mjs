import assert from 'node:assert/strict';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { seekLab, withServer } from '../emby-server.mjs';
import { buildPlans } from '../seek/seek-plan.mjs';

export async function prepareSelections(work, plans, {api,movies}, {username,password}) {
  const user=await api('/Users/New',{Name:username,Password:password});
  assert(user.Id && user.Policy?.IsAdministrator===false,'Expected a non-admin viewer');
  const path='/Users/'+user.Id;
  if(!user.HasPassword) await api(path+'/Password',{Id:user.Id,NewPw:password,CurrentPw:''});
  const viewer=await api('/Users/AuthenticateByName',{Username:username,Pw:password});
  assert(viewer.User?.Id===user.Id && viewer.User.Policy.IsAdministrator===false,'Viewer login failed');

  // The server has already verified a Range read against the first clip.
  // Wait until every file in the plan is visible to the viewer.
  const files=plans.map(s=>join(movies,s.hash+'.mkv').toLowerCase());
  let matches;
  for(let i=0;i<30;i++){
    const {Items}=await api(path+'/Items?Recursive=true&Fields=Path&IncludeItemTypes=Movie');
    matches=files.map(file=>Items.find(item=>item.Path?.toLowerCase()===file));
    if(matches.every(Boolean)) break;
    await sleep(500);
  }
  for(const [i,{label,plan}] of plans.entries()){
    const id=matches[i]?.Id;
    assert(id,'Missing '+label);
    const movie=await api(path+'/Items/'+id);
    assert(movie.Id===id && movie.Name && movie.MediaSources?.length===1 && movie.MediaSources[0].Id,
      'Ambiguous movie for '+label);
    const pin={itemId:id,sourceId:movie.MediaSources[0].Id,name:movie.Name,seekTargets:plan.map(p=>p.target)};
    writeFileSync(join(work,label+'.selection.json'),JSON.stringify(pin),{flag:'wx'});
  }
}

if(import.meta.main) {
  const session=process.argv[2];
  const work=seekLab(session);
  const config=JSON.parse(readFileSync(join(work,'lab.local.json')));
  const plans=buildPlans(work,JSON.parse(readFileSync(0,'utf8')));
  writeFileSync(join(work,'plans.json'),JSON.stringify(plans,null,2),{flag:'wx'});
  await withServer(config,async (server,credentials)=>{
    await prepareSelections(work,plans,server,credentials);
    console.log('SessionFolder',session);
    console.log('Ready for PC seek comparison');
    const end=Date.now()+25*60*1000;
    while(Date.now()<end && !existsSync(join(work,'stop'))) await sleep(500);
  },true,session);
}
