import {readAccount} from '../emby.mjs';
import {targetId} from './identity.mjs';
import {existsSync,mkdirSync,readFileSync,writeFileSync} from 'node:fs';
import {randomUUID} from 'node:crypto';

const dir=new URL('../../.private/harness/',import.meta.url);
const movieId=value=>typeof value==='string' && /^[A-Za-z0-9_-]{1,256}$/.test(value);
const identifiable=item=>movieId(item?.itemId) && movieId(item.sourceId) &&
  typeof item.name==='string' && !!item.name.trim().replace(/\.(mp4|mkv|webm|avi|mov)$/i,'').trim();
const unplayed=item=>item?.UserData?.Played===false && item.UserData.PlaybackPositionTicks===0;
const array=value=>Array.isArray(value)?value:[];

// Only fixed technical labels may leave the private candidate list. Do not
// trust catalog strings (including codec and range fields) in terminal output.
function publicInfo(item) {
  const label=(v,allowed)=>allowed.test(v)?v:'other';
  return {width:item.width,codec:label(item.codec,/^(?:av1|avc|h264|h265|hevc|vp9|mpeg2video)$/i),
    range:label(item.range,/^(?:sdr|hdr10?\+?|hdr|hlg|dv|dovi|dolbyvision|dolby vision)$/i),
    transfer:label(item.transfer,/^(?:smpte2084|arib-std-b67|bt709|pq|hlg)$/i),
    dvHint:item.dvHint,hdrHint:item.hdrHint,audio:item.audio,subtitles:item.subtitles};
}

function candidates(item) {
  const sources=array(item.MediaSources);
  return sources.flatMap(source=>{
    let tracks=array(source.MediaStreams);
    if(!tracks.length && sources.length===1) tracks=array(item.MediaStreams);
    const video=tracks.find(s=>s.Type==='Video' && Number.isSafeInteger(s.Width) && s.Width>0);
    const audio=tracks.filter(s=>s.Type==='Audio').length;
    const pin={name:item.Name,itemId:item.Id,sourceId:source.Id};
    if(!video || !audio || !identifiable(pin)) return [];
    const range=video.VideoRangeType||video.VideoRange||'';
    const hint=[source.Name,video.DisplayTitle,range,video.ExtendedVideoSubTypeDescription].join(' ');
    return [{...pin,audio,subtitles:tracks.filter(s=>s.Type==='Subtitle').length,
      width:video.Width,codec:video.Codec??'',range,transfer:video.ColorTransfer??'',
      dvHint:/\b(DV|DoVi|Dolby[ ._-]?Vision)\b/i.test(hint),
      hdrHint:/\b(HDR(10)?|HLG)\b/i.test(hint+' '+source.Path)}];
  });
}

function select(items,hdr) {
  if(hdr) return items.filter(i=>/hdr|hlg|pq|2084|arib|dolby/i.test(i.range+' '+i.transfer) || i.dvHint || i.hdrHint);
  const tags=i=>[i.width>=3800?'4K':i.width>=1800?'1080':'other',i.codec,i.range,
    i.audio>=2?'multi-audio':'',i.subtitles?'subs':''].filter(Boolean);
  const covered=new Set(), picks=[];
  for(let i=0;i<4;i++) {
    const score=item=>tags(item).filter(tag=>!covered.has(tag)).length;
    const first=items.filter(item=>!picks.some(p=>p.itemId===item.itemId)).sort((a,b)=>score(b)-score(a))[0];
    if(!first || !score(first)) break;
    picks.push(first);
    tags(first).forEach(tag=>covered.add(tag));
  }
  return picks;
}

// Metadata only. Use the same authorization header and fixed, no-redirect
// policy as EmbyAuthorization / the reference manifest; never call PlaybackInfo.
async function withCatalog(account,request,read) {
  const serverUrl=account.lines.get('main');
  const base=new URL(serverUrl);
  if(base.protocol!=='https:' || base.username || base.password || base.search || base.hash)
    throw Error('Invalid primary');
  const identity='Client="Noira QA", Device="Windows", DeviceId="catalog-'+randomUUID()+'", Version="1"';
  let token,userId;
  const api=async(path,method='GET',body,signal)=>{
    const headers={Authorization:'Emby '+(userId?'UserId="'+userId+'", ':'')+identity};
    if(token) headers['X-Emby-Token']=token;
    if(body) headers['Content-Type']='application/json';
    const timeout=AbortSignal.timeout(15000);
    const response=await request(base.href.replace(/\/+$/,'')+path,{method,headers,redirect:'error',
      signal:signal?AbortSignal.any([signal,timeout]):timeout,body:body?JSON.stringify(body):undefined});
    if(!response.ok) throw Error('Metadata request failed');
    if(path!=='/Sessions/Logout') return response.json();
  };
  const auth=await api('/Users/AuthenticateByName','POST',{Username:account.username,Pw:account.password});
  if(!movieId(auth.User?.Id) || typeof auth.AccessToken!=='string' || !auth.AccessToken) throw Error('Missing session');
  token=auth.AccessToken;
  userId=auth.User.Id;
  try {
    return await read(api,'/Users/'+userId+'/Items',serverUrl);
  } finally {
    // This catalog session is never reused by the app.
    await api('/Sessions/Logout','POST');
  }
}

// Read the selected item's server state independently of the app and its cached details.
// Normal playback honors existing progress. A benchmark restart needs stronger evidence.
export async function playbackProgress(account,target,receipt,request=fetch) {
  const qa={serverUrl:account.lines.get('main'),username:account.username};
  if(!identifiable(target)||target.selection!==targetId(target,qa)) return;
  return withCatalog(account,request,async(api,path)=>{
    const item=await api(path+'/'+target.itemId+'?Fields=MediaSources,UserData&EnableUserData=true');
    if(item.Id!==target.itemId||array(item.MediaSources).filter(s=>s.Id===target.sourceId).length!==1) return;
    const ticks=item.UserData?.PlaybackPositionTicks;
    if(!Number.isSafeInteger(ticks)||ticks<0) return;
    const previous=ticks>0&&receipt?.selection===target.selection&&/^[0-9a-f]{32}$/.test(receipt.run)&&
      Number.isSafeInteger(receipt.lastTestTicks)&&receipt.lastTestTicks>0&&
      Math.abs(ticks-receipt.lastTestTicks)<=2e7;
    const stage=previous&&(['complete','first-stop'].includes(receipt.stage)||
      receipt.stage==='interrupted'&&Number.isSafeInteger(receipt.interruptedAt)&&
      Date.now()>=receipt.interruptedAt&&Date.now()-receipt.interruptedAt<30*60*1000)?receipt.stage:undefined;
    return {ticks,stage,restartEligible:unplayed(item)||stage==='complete'&&receipt.restartEligible===true};
  });
}

async function catalog(account,offset,request) {
  return withCatalog(account,request,async(api,path,serverUrl)=>{
    const hdr=offset!==null;
    const fields='Fields=MediaSources,MediaStreams,UserData';
    const page=await api(path+'?Recursive=true&IncludeItemTypes=Movie&'+fields+
      '&EnableImages=false&Limit=40&Filters=IsUnplayed&EnableUserData=true'+
      (hdr?'&SortBy=CommunityRating&SortOrder=Descending&StartIndex='+offset:''));
    const items=[], budget=AbortSignal.timeout(24000);
    let lookups=0;
    for(const item of page.Items.slice(0,40).filter(unplayed).slice(0,hdr?32:40)) {
      if(!movieId(item.Id)) continue;
      let detail=item;
      if(!array(item.MediaSources?.[0]?.MediaStreams).length && lookups<(hdr?32:10) && !budget.aborted) {
        lookups++;
        try { detail=await api(path+'/'+item.Id+'?'+fields,'GET',undefined,budget); }
        catch { if(budget.aborted) break; continue; }
        if(detail.Id!==item.Id || (detail.UserData && !unplayed(detail))) continue;
      }
      items.push(...candidates(detail));
    }
    return select(items,hdr).map(item=>({...item,selection:targetId(item,{serverUrl,username:account.username})}));
  });
}

export async function discover(args,{directory=dir,account=readAccount,request=fetch}={}) {
  if(args[0]==='--pin') {
    const [,slot,file,index]=args;
    if(args.length!==4 || !['sdr','hdr','dv'].includes(slot) ||
       !/^(pending|hdr-\d+)$/.test(file) || !/^\d+$/.test(index)) throw Error('Expected slot, candidate file stem and index');
    try {
      const rows=JSON.parse(readFileSync(new URL(file+'.json',directory),'utf8'));
      const pick=Array.isArray(rows)&&rows[Number(index)];
      if(!identifiable(pick)||typeof pick.selection!=='string'||!/^[0-9A-F]{64}$/.test(pick.selection)) throw Error();
      writeFileSync(new URL(slot+'-fixed.json',directory),JSON.stringify(pick),{flag:'wx'});
      return {status:'pinned',slot};
    } catch { throw Error('Missing or unbound candidate, or existing fixed selection'); }
  }
  if(args.at(-2)!=='--target'||args.at(-1)!=='qa') throw Error('Discovery requires --target qa');
  const flags=args.slice(0,-2);
  if(flags.length && (flags[0]!=='hdr'||flags.length>2||!/^\d+$/.test(flags[1]??'0')))
    throw Error('Invalid discovery arguments');
  const offset=flags.length?Number(flags[1]??0):null;
  if(offset>64000) throw Error('Invalid catalog offset');
  const pending=new URL(offset===null?'pending.json':'hdr-'+offset+'.json',directory);
  if(existsSync(pending) || (offset===null && existsSync(new URL('confirmed.json',directory))))
    throw Error('A private selection already exists');
  try {
    const picks=await catalog(account(),offset,request);
    if(!picks.length) return {status:'no-candidates',played:0,candidates:[]};
    mkdirSync(directory,{recursive:true});
    writeFileSync(pending,JSON.stringify(picks,null,2),{flag:'wx'});
    return {status:'requires-confirmation',played:0,candidates:picks.map(publicInfo)};
  } catch { throw Error('Private metadata discovery failed'); }
}

if(import.meta.main) {
  try {
    const result=await discover(process.argv.slice(2));
    console.log(JSON.stringify(result));
    if(result.status==='no-candidates') process.exitCode=2;
  } catch(error) {
    console.error(error.message);
    process.exitCode=1;
  }
}
