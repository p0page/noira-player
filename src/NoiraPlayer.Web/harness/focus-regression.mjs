import { measureTabs } from './tab-performance.mjs';
import { chromium } from 'playwright-core';
import { preview } from 'vite';
import { join } from 'node:path';
import { writeFileSync } from 'node:fs';
import { collectFocus, inspect, regions, region, coverage, projectedTarget } from './focus-contract.mjs';

const resume=i=>'home-card:resume:media:id'+i;
const showCard='home-card:resume:media:series:show';
const latest=i=>'home-card:latest:media:id'+i;
const latestShow='home-card:latest:media:show';
const grid=i=>'library-card:movies:media:id'+i;
const library='home-card:libraries:library:movies';
const up=['ArrowUp','guide:home'], right=['ArrowRight',resume(1)];
const search=[up,['ArrowRight','guide:libraries'],['ArrowRight','guide:favorites'],['ArrowRight','guide:search']];
const settings=[...search,['ArrowRight','guide:settings']];
const account=[...settings,['ArrowRight','guide:logout']];
const changeLanguage=[...account,['Enter','choice:0'],['ArrowDown','choice:1']];
const tab=['rightShoulder',library], play='details-action:play';
// An independent path oracle. Every pair specifies exactly ONE input and its destination.
// Never use click(), focus() or the app's own "nearest" function to obtain an expected key.
const routeList=[...account,['Enter','choice:0'],
  ['ArrowDown','choice:1'],['ArrowDown','choice:2'],['Enter','choice:0'],['ArrowDown','choice:1']];
const paths={
  'server-single':[['start','server:select'],['ArrowRight','server:add'],['ArrowLeft','server:select'],
    ['Enter','auth:password'],['ArrowDown','auth:submit'],['ArrowUp','auth:password'],['Escape','server:select'],['moveRight','server:add'],['accept','auth:server-url'],
    ['back','server:select']],
  servers:[...routeList,['ArrowDown','choice:2'],['Enter','route:url'],
    ['ArrowDown','route:https'],['ArrowLeft','route:http'],['ArrowRight','route:https'],['ArrowRight','route:port'],
    ['ArrowDown','route:name'],['ArrowUp','route:port'],['ArrowDown','route:name'],['ArrowDown','route:save'],['ArrowDown','route:cancel'],
    ['Escape','choice:0'],['Escape','choice:0'],['ArrowDown','choice:1'],
    ['ArrowDown','choice:2'],['ArrowDown','choice:3'],['Enter','server:select'],
    ['ArrowDown','server:routes'],['ArrowRight','server:manage'],['ArrowLeft','server:routes'],
    ['Enter','choice:0'],['Escape','server:routes'],['ArrowUp','server:select'],
    ['moveRight','server:select'],['moveLeft','server:select'],['ArrowUp','server:close'],
    ['ArrowRight','server:account'],['ArrowDown','server:select'],['ArrowLeft','server:add'],
    ['ArrowRight','server:select'],['ArrowRight','server:select'],['ArrowRight','server:add'],
    ['Enter','auth:server-url'],['ArrowUp','auth:language'],['ArrowRight','auth:close'],
    ['ArrowDown','auth:server-url'],['ArrowDown','auth:https'],['ArrowDown','auth:username'],
    ['ArrowDown','auth:password'],['ArrowDown','auth:alias'],['ArrowDown','auth:submit'],
    ['ArrowRight','auth:only'],['Escape','server:select'],['ArrowDown','server:manage'],
    ['Enter','choice:0'],['ArrowDown','choice:1'],['Enter','server:alias'],['ArrowDown','server:save'],
    ['ArrowDown','server:cancel'],['Escape','choice:0'],['Escape','server:select'],
    ['Escape','guide:logout'],['ArrowLeft','guide:settings'],['ArrowLeft','guide:search']],
  'keyboard-parity':[right,['ArrowRight',resume(2)],['ArrowLeft',resume(1)],up,['ArrowDown',resume(1)]],
  'host-parity':[['moveRight',resume(1)],['moveRight',resume(2)],['moveLeft',resume(1)],
    ['moveUp','guide:home'],['moveDown',resume(1)]],
  language:[...changeLanguage,['Enter','choice:0'],['ArrowDown','choice:1'],['Enter',resume(0)],
    ...changeLanguage,['Enter','choice:1'],['ArrowUp','choice:0'],['Enter',resume(0)]],
  'expired-session':[['start','auth:password'],['ArrowUp','auth:username'],
    ['ArrowDown','auth:password'],['ArrowDown','auth:submit']],
  'login-store-en':[['start','auth:server-url'],['ArrowDown','auth:https'],['ArrowLeft','auth:http'],
    ['Enter','auth:http'],['ArrowRight','auth:https'],['ArrowRight','auth:port'],
    ['ArrowDown','auth:username'],['ArrowDown','auth:password']],
  'login-language':[['start','auth:server-url'],['ArrowUp','auth:language'],
    ['Enter','choice:0'],['ArrowDown','choice:1'],['Escape','auth:language'],
    ['accept','choice:0'],['moveDown','choice:1'],['back','auth:language'],
    ['Enter','choice:0'],['ArrowDown','choice:1'],['Enter','auth:language'],
    ['ArrowDown','auth:server-url'],['ArrowDown','auth:https'],['ArrowLeft','auth:http'],['Enter','auth:http'],
    ['ArrowUp','auth:server-url'],['ArrowUp','auth:language'],['Enter','choice:1'],['ArrowUp','choice:0'],['Enter','auth:language'],
    ['ArrowDown','auth:server-url'],['ArrowDown','auth:http']],
  episodes:[['start',showCard],['details',play],['ArrowRight','details-action:episodes'],['Enter','choice:1'],
    ['ArrowUp','choice:0'],['Enter','choice:0'],['ArrowDown','choice:1'],['Enter','choice:0'],
    ['ArrowDown','choice:1'],['Enter',play],['play-return',play],['Escape',showCard],
    ['play-return',showCard],['ArrowRight',resume(2)],['ArrowLeft',showCard],up,['Enter',showCard]],
  login:[['start','auth:server-url'],['ArrowUp','auth:language'],['ArrowDown','auth:server-url'],['ArrowDown','auth:https'],['ArrowLeft','auth:http'],
    ['ArrowRight','auth:https'],['ArrowRight','auth:port'],['ArrowDown','auth:username'],
    ['ArrowDown','auth:password'],['ArrowDown','auth:submit'],['ArrowDown','auth:submit'],['ArrowUp','auth:password'],
    ['Enter','auth:password'],['Escape','auth:password'],['ArrowDown','auth:submit']],
  'bootstrap-error':[['start','auth:retry'],['ArrowUp','auth:retry'],['Enter',resume(0)]],
  'home-error':[['start','home-retry'],['ArrowUp','guide:home'],['ArrowDown','home-retry'],['Enter',resume(0)]],
  guide:[right,up,['ArrowRight','guide:libraries'],['ArrowRight','guide:favorites'],
    ['ArrowRight','guide:search'],['ArrowRight','guide:settings'],['ArrowRight','guide:logout'],
    ['ArrowRight','guide:logout'],['ArrowLeft','guide:settings'],['ArrowLeft','guide:search'],
    ['ArrowLeft','guide:favorites'],['ArrowLeft','guide:libraries'],['ArrowDown',library]],
  settings:[...settings,['Enter','settings:sdr'],['ArrowRight','settings:sdr'],['moveDown','settings:hdr'],
    ['moveLeft','settings:hdr'],['moveDown','settings:save'],['accept','guide:settings'],
    ['Enter','settings:sdr'],['ArrowDown','settings:hdr'],['ArrowDown','settings:save'],
    ['ArrowLeft','settings:cancel'],['ArrowLeft','settings:reset'],['Enter','settings:reset'],
    ['Escape','guide:settings'],['Enter','settings:sdr'],['ArrowUp','settings:close'],
    ['Enter','guide:settings'],['Enter','settings:sdr'],['accept','settings:save'],['back','guide:settings'],
    ['ArrowRight','guide:logout'],['ArrowLeft','guide:settings'],['ArrowLeft','guide:search']],
  'guide-back':[right,up,['Escape',resume(1)],['ArrowLeft',resume(0)]],
  'empty-favorites':[['leftShoulder','guide:favorites'],['rightShoulder',resume(0)],
    ['leftShoulder','guide:favorites'],['leftShoulder',library],['rightShoulder','guide:favorites']],
  'tab-reversal':[right,tab,['leftShoulder',resume(1)],up,['ArrowRight','guide:libraries'],
    ['leftShoulder',resume(1)],['leftShoulder','favorite-card:id0'],['rightShoulder',resume(1)]],
  'tab-history':[right,['ArrowDown',latest(3)],tab,['Enter',grid(0)],
    ['ArrowRight',grid(1)],['ArrowDown',grid(10)],['rightShoulder','favorite-card:id0'],
    ['ArrowRight','favorite-card:id1'],['rightShoulder',latest(3)],
    ['menu','guide:home'],['ArrowRight','guide:libraries'],['ArrowDown',grid(10)],
    ['rightShoulder','favorite-card:id1'],['leftShoulder',grid(10)],['back',library],
    ['leftShoulder',latest(3)],['rightShoulder',library]],
  'tab-cache':[up,['ArrowRight','guide:libraries'],['ArrowRight','guide:favorites'],
    ['ArrowDown','favorite-card:id0'],['ArrowUp','guide:favorites'],
    ['ArrowLeft','guide:libraries'],['ArrowLeft','guide:home'],
    ['ArrowRight','guide:libraries'],['ArrowRight','guide:favorites'],
    ['ArrowDown','favorite-card:id0'],['ArrowUp','guide:favorites'],
    ['ArrowLeft','guide:libraries'],['ArrowDown',library],['Enter',grid(0)],
    ['Enter',play],['Escape',grid(0)]],
  'guide-tabs':[up,['ArrowRight','guide:libraries'],['ArrowRight','guide:favorites'],
    ['ArrowDown','favorite-card:id0'],['ArrowUp','guide:favorites'],
    ['ArrowLeft','guide:libraries'],['ArrowLeft','guide:home'],['ArrowDown',resume(0)]],
  'guide-retry':[up,['ArrowRight','guide:libraries'],['ArrowRight','guide:favorites'],
    ['ArrowDown','favorites-retry'],['Enter','favorite-card:id0']],
  'login-recovery':[['start','auth:server-url'],['ArrowDown','auth:https'],['ArrowDown','auth:username'],
    ['ArrowDown','auth:password'],['ArrowDown','auth:submit'],['Enter','auth:server-url'],['ArrowDown','auth:https']],
  resume:[['ArrowLeft',resume(0)],...Array.from({length:12},(_,i)=>['ArrowRight',resume(i+1)]),
    ['ArrowRight',resume(12)],['ArrowLeft',resume(11)]],
  rows:[right,['ArrowDown',latest(3)],['ArrowUp',resume(1)]],
  'latest-series':[['start',latestShow],['ArrowRight',latest(2)],['ArrowLeft',latestShow],
    ['accept',play],['ArrowRight','details-action:episodes'],['Enter','choice:1'],
    ['Escape','details-action:episodes'],['Escape',latestShow]],
  'latest-wrap':[['start',latest(0)],...Array.from({length:10},(_,i)=>['ArrowRight',latest(i+1)]),
    ['ArrowRight',latestShow],['ArrowLeft',latest(10)],['ArrowRight',latestShow]],
  'viewport-tall':[['ArrowDown'],['ArrowDown'],['ArrowUp'],['ArrowUp',resume(0)]],
  'viewport-offset':[['ArrowDown'],['ArrowUp',resume(0)]],
  'viewport-return':[['ArrowDown',latest(2)],['accept',play],['back',latest(2)],
    ['ArrowDown','home-card:nextUp:media:id0'],['ArrowUp',latest(2)],
    ['accept',play],['back',latest(2)],tab,['leftShoulder',latest(2)],['ArrowRight',latest(3)]],
  'viewport-stack':[['ArrowDown',latest(2)],['ArrowDown','home-card:nextUp:media:id0'],
    ['ArrowDown',library],['Enter',grid(0)],['ArrowDown',grid(9)],['ArrowDown',grid(18)],
    ['ArrowDown',grid(27)],['ArrowUp',grid(18)],['Enter',play],['Escape',grid(18)],
    ['Escape',library],['ArrowUp','home-card:nextUp:media:id0']],
  'viewport-reflow':[['ArrowDown'],['ArrowDown','home-card:nextUp:media:id0'],
    ['ArrowDown',library],['ArrowUp','home-card:nextUp:media:id0'],['Enter',play],
    ['ArrowRight','details-action:favorite'],['ArrowRight','details-action:played'],
    ['Enter','details-action:played'],['Escape','home-card:nextUp:media:id0']],
  'viewport-resize':[right,['ArrowDown'],['resize',latest(3)],['ArrowUp',resume(1)]],
  'empty-row':[right,['ArrowDown','home-card:nextUp:media:id0'],['ArrowUp',resume(1)]],
  refresh:[right,up,['Enter',resume(1)],['ArrowRight',resume(2)]],
  removal:[right,up,['Enter',resume(2)],['ArrowLeft',resume(0)]],
  'play-return':[right,['play-return',resume(1)],['ArrowRight',resume(2)]],
  'short-row':[right,['ArrowDown',latest(3)],['ArrowDown','home-card:nextUp:media:id0'],['ArrowUp',latest(3)]],
  append:[right,['append',resume(1)],['ArrowLeft',resume(0)]],
  // The library tile spans two posters. Break its exact center tie in reading order.
  'last-row':[right,['ArrowDown',latest(3)],['ArrowDown','home-card:nextUp:media:id0'],
    ['ArrowDown',library],['ArrowDown','home-card:latest%3Amovies:media:id0'],['ArrowUp',library]],
  library:[tab,['Enter',grid(0)],['ArrowDown',grid(9)],['moveLeft',grid(9)],['ArrowLeft',grid(9)],
    ['ArrowUp',grid(0)],['ArrowLeft',grid(0)],['ArrowUp','guide:libraries'],['ArrowDown',grid(0)],
    ['ArrowRight',grid(1)],['ArrowDown',grid(10)],
    ['Enter',play],['Escape',grid(10)],['ArrowRight',grid(11)]],
  'library-error':[tab,['Enter','library-retry:movies'],['ArrowUp','guide:libraries'],
    ['ArrowDown','library-retry:movies'],['Enter',grid(0)]],
  'library-forbidden':[tab,['Enter','library-retry:movies'],['Escape',library],['Enter',grid(0)]],
  favorites:[tab,['rightShoulder','favorite-card:id0'],['ArrowRight','favorite-card:id1'],
    ['Enter',play],['Escape','favorite-card:id1'],['ArrowLeft','favorite-card:id0'],
    ['ArrowLeft','favorite-card:id0'],['ArrowUp','guide:favorites']],
  'favorites-error':[tab,['rightShoulder','favorites-retry'],['ArrowUp','guide:favorites'],
    ['ArrowDown','favorites-retry'],['Enter','favorite-card:id0']],
  search:[...search,['Enter','search-input'],['ArrowDown','search-card:id0'],['ArrowRight','search-card:id1'],
    ['Enter',play],['Escape','search-card:id1'],['ArrowLeft','search-card:id0'],
    ['ArrowLeft','search-card:id0'],['ArrowUp','search-input']],
  'search-error':[...search,['Enter','search-input'],['ArrowDown','search-retry'],['ArrowUp','search-input'],
    ['ArrowDown','search-retry'],['Enter','search-card:id0']],
  details:[right,['details',play],['ArrowRight','details-action:favorite'],['ArrowRight','details-action:played'],
    ['ArrowDown','details-action:info'],['ArrowDown','details-action:cast:0'],['ArrowRight','details-action:cast:1'],
    ['Enter','choice:0'],['Escape','details-action:cast:1'],['ArrowLeft','details-action:cast:0'],
    ['Enter','choice:0'],['Enter','choice:close'],['Escape','choice:0'],['Escape','details-action:cast:0'],
    ['ArrowUp','details-action:info'],['Escape',resume(1)],['ArrowRight',resume(2)]],
  'scrolled-return':[...Array.from({length:8},(_,i)=>['ArrowRight',resume(i+1)]),
    ['ArrowLeft',resume(7)],['ArrowLeft',resume(6)],['details',play],['Escape',resume(6)],['ArrowRight',resume(7)]],
  'details-controls':[right,['details',play],['ArrowRight','details-action:favorite'],
    ['ArrowRight','details-action:played'],['ArrowDown','details-action:info'],
    ['Enter','choice:close'],['Escape','details-action:info']],
  'details-back':[['details',play],['ArrowUp','details-action:back'],['Enter',resume(0)]],
  'details-menu':[['details',play],['ArrowRight','details-action:favorite'],
    ['menu','guide:home'],['menu','details-action:favorite'],['ArrowLeft',play],['Escape',resume(0)]],
  'source-resume':[right,['details',play],['play-return',play],['ArrowDown','details-action:source'],
    ['Enter','choice:0'],['ArrowDown','choice:1'],['Enter','details-action:source'],
    // The center of the source tile projects to Restart once a stop exists.
    ['ArrowUp','details-action:restart'],['ArrowLeft',play],['play-return',play],['Escape',resume(1)]],
  tracks:[['details',play],['ArrowDown','details-action:source'],['Enter','choice:0'],
    ['ArrowDown','choice:1'],['Enter','details-action:source'],['ArrowRight','details-action:audio'],
    ['Enter','choice:0'],['Escape','details-action:audio'],['ArrowRight','details-action:subtitle'],
    ['Enter','choice:1'],['Escape','details-action:subtitle'],['ArrowRight','details-action:info']],
  chapters:[['details',play],['ArrowRight','details-action:restart'],['ArrowRight','details-action:favorite'],
    ['ArrowRight','details-action:played'],['ArrowRight','details-action:chapters'],['Enter','choice:0'],
    ['ArrowDown','choice:1'],['Escape','details-action:chapters']],
  'long-info':[['details',play],['ArrowDown','details-action:info'],['Enter','choice:close'],
    ['ArrowLeft','choice:down'],['ArrowLeft','choice:up'],['ArrowRight','choice:down'],
    ['Escape','details-action:info']],
  dialog:[...account,['Enter','choice:0'],['rightShoulder','choice:0'],
    ['Escape','guide:logout'],['ArrowLeft','guide:settings'],['ArrowLeft','guide:search']],
};
async function mount(page,id){
  await page.addInitScript(id=>{
    window.pageY=()=>document.querySelector('main')?.scrollTop??0;
    const host=new EventTarget();
    let booted=false;
    host.postMessage=({id:request,type,payload,returnId,inputVersion})=>{
      if(type==='host.ready' && inputVersion===1) window.readyId=returnId??0;
      if(type==='host.nativeBack') window.nativeBackCount=(window.nativeBackCount??0)+1;
      if(!request) return;
      if(type==='settings.language') sessionStorage.setItem('hostLanguage',payload.language);
      if(type==='settings.setAudioDelay') window.audioDefaults=payload;
      if(type==='playback.nativePlayItem') {
        window.playedItem=payload.itemId;
        window.playedName=payload.itemName;
        window.playedTicks=payload.startPositionTicks;
        window.playedSource=payload.mediaSourceId;
        window.playedVersions=payload.versions;
        window.playbackId=payload.playbackId;
      }
      const single=id==='server-single';
      const session=single||id.startsWith('login')?null:{serverUrl:'https://media.test',userId:'me',userName:'me',
        accessToken:'fixture',authorization:'fixture'};
      const trust=id==='servers' && type==='servers.change' && payload.action==='route-edit' &&
        payload.routeId==='second' && payload.routeUrl==='http://alternate.test:8096' && !payload.confirmedUrl;
      const ok=!trust && !(id==='bootstrap-error' && type==='auth.bootstrap' && !booted);
      if(type==='auth.bootstrap') booted=true;
      const result=type==='auth.bootstrap'?{session,isXbox:!single,
        ...(single?{revision:'v1',activeServerId:'',servers:[
          {id:'saved',serverUrl:'https://media.test',userName:'user',alias:'',iconSeed:42,expired:true},
        ]}:{}),
        ...(id==='servers'||id==='settings'?{revision:'v1',activeServerId:'home',servers:[
          {id:'home',serverUrl:session.serverUrl,userName:'me',alias:'Home',iconSeed:4,expired:false,
            routes:[{id:'first',url:session.serverUrl,alias:''},{id:'second',url:'https://alternate.test',alias:'Backup'}]},
          {id:'movies',serverUrl:'https://movies.test',userName:'me',alias:'Movies',iconSeed:5,expired:false},
        ]}:{}),
        language:id==='login-store-en'||id==='episodes'?'en-US':sessionStorage.getItem('hostLanguage')??'zh-CN'}:
        type==='settings.getAudioDelay'?(window.audioDefaults??{sdrMs:0,hdrMs:125}):
        type==='emby.setUserData'?{[payload.field]:payload.value}:type==='search.editQuery'?{value:'movie'}:{};
      setTimeout(()=>host.dispatchEvent(new MessageEvent('message',{data:{
        id:request,ok,result,error:ok?undefined:{code:trust?'route-confirm':'test',message:'test'},
      }})),type==='search.editQuery'?100:0);
    };
    (window.chrome ??= {}).webview = host;
  },id);
  const stress=id==='tab-performance' || id==='viewport-deep';
  const views=stress ? Array.from({length:8},(_,i)=>({Id:'movies'+i,Name:'Movies '+i,CollectionType:'movies'}))
    : [{Id:'movies',Name:'Movies',CollectionType:'movies'}];
  const movies=Array.from({length:stress?24:['generated-grid','viewport-stack'].includes(id)?31:13},(_,i)=>({Name:'Movie '+i,Id:'id'+i,Type:'Movie'}));
  if(stress || id==='library' || id==='details') for(const movie of movies) movie.ImageTags={Primary:'p'};
  if(id==='episodes'||id==='latest-series') for(const i of [0,1]) Object.assign(movies[i],{
    Type:'Episode', SeriesId:'show', SeriesName:'North', Name:i?'Night':'Day',
    ParentIndexNumber:i+1, IndexNumber:1, SeasonId:'season'+i,
    RunTimeTicks:36000000000, UserData:{PlaybackPositionTicks:0},
  });
  const pending=Promise.withResolvers();
  let loads=0,failed=false;
  let offline=id==='home-error' ? 4 : 0;
  const requests={home:0,views:0,favorites:0,library:0};
  const opened=[];
  await page.route('https://media.test/**',async route=>{
    const url=new URL(route.request().url()),path=url.pathname;
    const headers={'Access-Control-Allow-Origin':'*'};
    if(route.request().method()==='GET'){
      if(offline>0) {
        --offline;
        return route.fulfill({headers,status:503,json:{}});
      }
      if(id==='expired-session') return route.fulfill({headers,status:401,json:{}});
      if(path.endsWith('/Resume')) requests.home++;
      if(path.endsWith('/Views')) requests.views++;
      if(path.endsWith('/Items') && url.searchParams.get('Filters')==='IsFavorite') requests.favorites++;
      if(path.endsWith('/Items') && url.searchParams.get('ParentId')==='movies') requests.library++;
    }
    if(id==='empty-favorites' && url.searchParams.get('Filters')==='IsFavorite')
      return route.fulfill({headers,json:{Items:[],TotalRecordCount:0}});
    if(id==='latest-wrap'){
      if(path.endsWith('/Resume')) return route.fulfill({headers,json:{Items:[]}});
      if(path.endsWith('/Latest') && !url.searchParams.has('ParentId'))
        return route.fulfill({headers,json:[
          ...movies.slice(0,11),
          ...[101,103,105,107,110,112,114,118,120,126,128,135,140].map((n,i)=>({
            Id:'ep'+n, Type:'Episode', SeriesId:'show', SeriesName:'南城故事：消失在雨夜的最后一班列车',
            ParentIndexNumber:i<8?12:11,IndexNumber:n,
          })),
        ]});
      if(path.endsWith('/Items') && url.searchParams.get('IncludeItemTypes')==='Movie,Series')
        return route.fulfill({headers,json:{Items:[]}});
    }
    if(id==='latest-series'){
      if(path.endsWith('/Resume')) return route.fulfill({headers,json:{Items:[]}});
      if(path.endsWith('/Latest') && !url.searchParams.has('ParentId'))
        return route.fulfill({headers,json:Array.from({length:24},(_,i)=>({
          Id:'ep'+i, Type:'Episode', Name:'第'+(101-i)+'集', SeriesId:'show',
          ParentIndexNumber:2, IndexNumber:24-i,
        }))});
      const series={Id:'show',Name:'North',Type:'Series',ProductionYear:2025};
      if(url.searchParams.get('Ids')==='show') return route.fulfill({headers,json:{Items:[series]}});
      if(path.endsWith('/Items') && url.searchParams.get('IncludeItemTypes')==='Movie,Series')
        return route.fulfill({headers,json:{Items:[series,...movies.slice(2).map(m=>({...m,ImageTags:{Primary:'cover'}}))]}});
      if(path.endsWith('/Items/show')) return route.fulfill({headers,json:series});
      if(path.includes('/Images/')) return route.fulfill({headers,contentType:'image/svg+xml',
        body:'<svg xmlns="http://www.w3.org/2000/svg" width="200" height="300"><rect width="200" height="300" fill="'+
          (path.includes('/show/')?'#cf9483':'#384967')+'"/></svg>'});
    }
    if((id==='episodes'||id==='latest-series') && url.searchParams.get('ParentId')==='show')
      return route.fulfill({headers,json:{Items:movies.slice(0,2),TotalRecordCount:2}});
    if(path.includes('/Images/')) return route.fulfill({headers,contentType:'image/svg+xml',
      body:'<svg xmlns="http://www.w3.org/2000/svg" width="200" height="300"/>'});
    if(id==='append' && path.endsWith('/Latest') && url.searchParams.has('ParentId')) await pending.promise;
    const error=!failed && path.endsWith('/Items') && (
      (['library-error','library-forbidden'].includes(id) && url.searchParams.has('ParentId')) ||
      (['favorites-error','guide-retry'].includes(id) && url.searchParams.get('Filters')==='IsFavorite') ||
      (id==='search-error' && url.searchParams.has('SearchTerm')));
    if(error) failed=true;
    if(id==='details' && path.endsWith('/Items/p1'))
      return route.fulfill({headers,json:{Id:'p1',Overview:'A library biography. '.repeat(10)}});
    const item=movies.find(m=>path.endsWith('/Items/'+m.Id));
    if(item) opened.push(item.Id);
    if(path.endsWith('/Resume') && ++loads>1 && id==='removal') movies.splice(1,1);
    if(item && (id==='tracks'||id==='source-resume')) item.MediaSources=[0,1].map(i=>({Id:'source'+i,Name:'Version '+i,
      Container:'mkv',DefaultSubtitleStreamIndex:3,MediaStreams:[
        {Type:'Video',Index:0,Codec:'h264',Height:1080},{Type:'Audio',Index:1,Language:'eng',IsDefault:true},
        {Type:'Audio',Index:2,Language:'zho'},{Type:'Subtitle',Index:3,Language:'chs',Codec:'srt'}]}));
    if(item && id==='details') item.People=[{Id:'p1',Name:'Ada',Type:'Director'},{Id:'p2',Name:'Li',Type:'Actor'}];
    if(item && id==='chapters') Object.assign(item,{RunTimeTicks:36000000000,UserData:{PlaybackPositionTicks:1200000000},
      Chapters:Array.from({length:20},(_,i)=>({Name:'Chapter '+i,StartPositionTicks:i*1000000000}))});
    if(item && id==='long-info') item.Overview='Long text to exercise the dialog scroll actions. '.repeat(100);
    const json=item ??
      (path.endsWith('/Resume')?{Items:(id==='viewport-reflow'?movies.slice(0,1):movies).map(m=>({...m,ImageTags:{Primary:'cover'},
        RunTimeTicks:36000000000,UserData:{PlaybackPositionTicks:1200000000}}))}
      :path.endsWith('/Views')?{Items:views}
      :path.endsWith('/Latest')?(id==='empty-row'?[]:movies):path.endsWith('/NextUp')?{Items:movies.slice(0,1)}
      :{Items:path.endsWith('/Items')?movies:[],TotalRecordCount:movies.length});
    const failureStatus=id==='library-forbidden'?403:500;
    return route.fulfill({headers,status:error?failureStatus:200,json});
  });
  return {append:pending.resolve,opened,requests,loads:()=>loads};
}

// This is deliberately separate from normal journeys: those still require
// the DOM and spatial owner to agree on every step. Here the host refuses
// DOM focus, and we verify the rendered result and command target instead.
async function blockedDomFocus() {
  const page=await browser.newPage({viewport:{width:1280,height:720}});
  const trace=[];
  let sequence=0;
  try {
    await mount(page,'host-handoff');
    await page.addInitScript(()=>{
      window.generatedKeys=0;
      for (const type of ['keydown','keyup']) addEventListener(type,event=>{
        if (!event.isTrusted) window.generatedKeys++;
      },true);
      const original=HTMLElement.prototype.focus;
      HTMLElement.prototype.focus=function(...args){
        if(!this.matches('button[data-focus-key]')) original.apply(this,args);
      };
    });
    await page.goto(server.resolvedUrls.local[0]);
    await page.waitForSelector('.media-card[data-focused=true]',{timeout:4000});
    for(const [command,key] of [
      ['moveRight',resume(1)],['moveRight',resume(2)],['moveLeft',resume(1)],
      ['moveUp','guide:home'],['moveRight','guide:libraries'],['moveRight','guide:favorites'],
      ['moveDown','favorite-card:id0'],['moveUp','guide:favorites'],['moveLeft','guide:libraries'],
      ['moveLeft','guide:home'],['back',resume(1)],['moveUp','guide:home'],
      ['moveDown',resume(1)],['accept',resume(1)],
    ]){
      for(const phase of ['pressed','released']) await page.evaluate(data=>
        window.chrome.webview.dispatchEvent(new MessageEvent('message',{data})),
        {type:'host.input',version:1,sequence:++sequence,source:'gamepad',command,phase,timestamp:Date.now()});
      await page.waitForTimeout(410);
      const result=await page.evaluate(()=>{
        const [el,...others]=document.querySelectorAll('[data-focus-key][data-focused=true]');
        if(!el || others.length || document.activeElement!==document.body) return {error:'invalid-host-handoff'};
        const play=el.querySelector('.resume-action');
        const wide=document.querySelectorAll('[data-kind=resume] [data-card-variant=wide]');
        const box=el.getBoundingClientRect();
        const glow=play && getComputedStyle(play.querySelector('.play-orbit')).boxShadow;
        const lens=document.querySelector('.guide__lens');
        const lit=[...document.querySelectorAll('.resume-action,.guide__button,.guide__lens')].filter(n=>
          getComputedStyle(n).backgroundColor==='rgb(46, 40, 86)' &&
          getComputedStyle(n).boxShadow.includes('146, 121, 255'));
        const aligned=lens && getComputedStyle(lens).opacity==='1' &&
          Math.abs(lens.getBoundingClientRect().left-box.left)<.5 &&
          Math.abs(lens.getBoundingClientRect().width-box.width)<.5;
        const grid=el.closest('.library-page__grid');
        const lane=grid && [...grid.children].every(cell=>
          Number(getComputedStyle(cell).opacity)===(cell.offsetTop===el.parentElement.offsetTop ? 1 : .48));
        return {key:el.dataset.focusKey,wide:wide.length===1 && el===wide[0],width:box.width,
          visible:box.left>=0 && box.right<=innerWidth+1 && box.top>=0 && box.bottom<=innerHeight,
          pill:lit.length===1 && (play ? lit[0]===play : lit[0]===lens && aligned),glow:glow?.includes('rgb(145, 87, 255)'),
          outline:getComputedStyle(el).outlineStyle,current:el.getAttribute('aria-current'),lane,
          generatedKeys:window.generatedKeys,played:window.playedItem,nativeBackCount:window.nativeBackCount??0};
      });
      trace.push({command,expected:key,...result});
      if(key!==result.key || result.generatedKeys!==0 || !result.visible || result.nativeBackCount!==0 ||
          (key.startsWith('home-card:resume') && (!result.wide || result.width<500 || !result.glow || !result.pill)) ||
          (key.startsWith('guide:') && (!result.pill || result.outline!=='none' || result.current!=='page')) ||
          (key.startsWith('favorite-card:') && !result.lane) ||
          (command==='accept' && result.played!=='id1')) throw Error('host-handoff:'+JSON.stringify(trace.at(-1)));
      if(sequence===2 || sequence===10) await page.screenshot({path:join(dir,'host-handoff-'+sequence+'.png')});
    }
    return {status:'pass',trace};
  } catch(error) {
    const errors=[error.message];
    await captureFailure(page,'host-handoff-failed',errors);
    return {status:'fail',error:errors.join('; '),trace};
  } finally { await page.close(); }
}

const [, ,outDir,dir]=process.argv;
const server=await preview({build:{outDir},preview:{host:'127.0.0.1',port:0}});
const cases=[];
let handoff,tabPerformance;
let browser;
// Compare actual, decoded artwork on the first return frame, before the normal
// settling wait. Include the same movie in different rows and lazy grid slots.
function rememberArt(){
  window.beforeArt=[...document.querySelectorAll('.media-card')].flatMap(card=>{
    const img=card.querySelector('img');
    const r=img?.getBoundingClientRect();
    if(!img?.naturalWidth || r.right<=0 || r.left>=innerWidth || r.bottom<=0 || r.top>=innerHeight) return [];
    return [[card.dataset.focusKey,img.dataset.artPath,img.dataset.shape]];
  });
}
function watchArtReturn(){
  window.returnArt=null;
  function frame(){
    if(document.querySelector('.details-page')) return requestAnimationFrame(frame);
    const missing=window.beforeArt.filter(([key,path,shape])=>{
      const img=document.querySelector('[data-focus-key="'+CSS.escape(key)+'"] img');
      return !img?.complete || !img.naturalWidth || !img.offsetWidth ||
        img.dataset.artPath!==path || img.dataset.shape!==shape;
    });
    window.returnArt={total:window.beforeArt.length,missing:missing.map(([key])=>key)};
  }
  requestAnimationFrame(frame);
}
// Keep the original assertion and trace even if screenshot capture also fails.
async function captureFailure(page,id,errors){
  try { await page.screenshot({path:join(dir,id+'.png')}); }
  catch(error) { errors.push(error.message.slice(0,250)); }
}
async function exercise([id,steps,width=1920]){
  const page=await browser.newPage({viewport:{width,height:id==='viewport-tall'?1280:width*9/16}});
  page.setDefaultTimeout(3000);
  const errors=[],trace=[];
  page.on('pageerror',e=>errors.push(e.message));
  let append,sequence=0;
  try{
    const fixture=await mount(page,id);
    append=fixture.append;
    await page.goto(server.resolvedUrls.local[0]);
    const path=steps[0][0]==='start'?steps:[['start',resume(0)],...steps];
    let detailsId;
    let expectedLanguage='zh-CN';
    for(const [action,fixed] of path){
      const projected=projectedTarget(trace,action);
      const expected=fixed??projected;
      if(!expected) throw Error('no independent target for '+action);
      const origin=trace.at(-1)?.active;
      const deck=id==='viewport-return' || id==='viewport-deep';
      const release=deck && action==='back' && trace.some(t=>t.action==='back');
      if(deck && action==='accept') await page.evaluate(()=>{
        window.browseRoot=document.querySelector('main');
      });
      // A second details visit evicts the deck. Also exercise pressure with
      // a live tab, which must survive and still support a shoulder switch.
      if(release || (id==='viewport-return' && action==='rightShoulder')) await page.evaluate(async()=>{
        const active=document.activeElement;
        const root=document.querySelector('main');
        window.chrome.webview.dispatchEvent(new MessageEvent('message',
          {data:{type:'host.lifecycle',event:'memory-pressure'}}));
        await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
        if(document.activeElement!==active || !root.isConnected) throw Error('pressure-stole-focus');
      });
      const checkArt=id==='library' || id==='details';
      if(checkArt && expected===play) await page.evaluate(rememberArt);
      // A modal dismissal keeps the same details page and its underlying artwork.
      const returnToProfile = checkArt && action==='Escape' && expected.startsWith('choice:');
      const returnToCards = checkArt && action==='Escape' && !returnToProfile && !expected.startsWith('details-action:');
      if(returnToCards) await page.evaluate(watchArtReturn);
      const returning=['viewport-return','viewport-stack','scrolled-return','viewport-reflow','viewport-deep'].includes(id) &&
        ['back','Escape','leftShoulder'].includes(action);
      if(returning) await page.evaluate(key=>{
        window.returnFrames=[];
        const sample=()=>{
          const el=document.querySelector('main [data-focus-key="'+CSS.escape(key)+'"]');
          if(el){
            const box=el.getBoundingClientRect();
            const point=[window.pageY(),box.top,box.left];
            if(point.some((n,i)=>n!==window.returnFrames.at(-1)?.[i])) window.returnFrames.push(point);
          }
          window.returnFrame=requestAnimationFrame(sample);
        };
        window.returnFrame=requestAnimationFrame(sample);
      },expected);
      const trackScroll=(id==='generated-rails' || id==='generated-grid') && /^Arrow(Up|Down)$/.test(action);
      if(trackScroll) await page.evaluate(()=>{
        window.scrollSteps=[window.pageY()];
        const sample=()=>{
          if(window.scrollSteps.at(-1)!==window.pageY()) window.scrollSteps.push(window.pageY());
          window.scrollFrame=requestAnimationFrame(sample);
        };
        sample();
      });
      // Use the expected card, not the last control on the detail page or the response under test.
      if(expected===play && (action==='details' || action==='Enter' || action==='accept')){
        const from=trace.at(-1)?.expected;
        detailsId=id==='latest-series' ? 'id0' : id==='episodes' ? (from==='choice:1'?'id1':'id0') : from?.split(':').at(-1);
      }
      if(id==='viewport-offset' && action==='ArrowUp'){
        await page.evaluate(()=>document.querySelector('main').scrollTop=240);
        if(await page.evaluate(()=>window.pageY())!==240) errors.push('offset-not-exercised');
      }
      if(action==='resize'){
        await page.setViewportSize({width:1280,height:640});
      } else if(action==='play-return'){
        await page.evaluate(()=>{window.playedItem=null;});
        await page.keyboard.press('Enter');
        await page.waitForFunction(()=>window.playedItem);
        if(await page.evaluate(()=>window.playedItem)!=='id1') errors.push('wrong-playback-item');
        const secondLaunch=trace.some(step=>step.action==='play-return');
        if(id==='source-resume'){
          if(!await page.evaluate(()=>window.playedVersions?.length===2 && window.playedVersions.every((v,i)=>
            v.id==='source'+i && v.tracks.some(t=>t.kind==='Subtitle' && t.index===3))))
            errors.push('missing-launch-choices');
          const [source,ticks]=await page.evaluate(()=>[window.playedSource,window.playedTicks]);
          if(source!==(secondLaunch?'source1':'source0') || ticks!==(secondLaunch?1020e7:0))
            errors.push('wrong-source-resume:'+source+':'+ticks);
        }
        if(id==='episodes' && await page.evaluate(()=>window.playedName)!=='North · S2 E1 · Night')
          errors.push('wrong-episode-title');
        if(id==='episodes' && await page.evaluate(()=>window.playedTicks)!==(origin===showCard?9000000000:0))
          errors.push('wrong-episode-offset');
        const returnId=trace.length+1;
        const playbackId=await page.evaluate(()=>window.playbackId);
        const before=await page.evaluate(()=>window.readyId);
        await page.evaluate(()=>window.chrome.webview.dispatchEvent(new MessageEvent('message',
          {data:{type:'host.lifecycle',event:'playback-report-result',playbackId:window.playbackId,outcome:'accepted'}})));
        if(await page.evaluate(()=>window.readyId)!==before) errors.push('receipt-acknowledged-as-return');
        await page.evaluate(progress=>window.chrome.webview.dispatchEvent(new MessageEvent('message',
          {data:{type:'host.lifecycle',event:'playback-returned',...progress}})),
          id==='source-resume'?{returnId,playbackId,completed:false,itemId:'id1',
            mediaSourceId:secondLaunch?'source1':'source0',positionTicks:1020e7}:
          id==='episodes'?{returnId,playbackId,completed:false,itemId:'id1',positionTicks:9000000000}:{returnId});
        if(await page.evaluate(()=>window.readyId)!==returnId) errors.push('missing-return-ack');
      } else if(action==='append'){
        if(await page.locator('[data-focus-scope="home-row:latest%3Amovies"]').count()) errors.push('row-not-delayed');
        append();
        await page.locator('[data-focus-scope="home-row:latest%3Amovies"]').waitFor();
      } else if(action==='start') {
        await page.waitForFunction(()=>document.activeElement?.dataset.focusKey);
      } else if(action==='Enter' && ((id==='language' && expected===resume(0)) ||
          (id==='login-language' && expected==='auth:language'))){
        expectedLanguage=origin==='choice:1'?'en-US':'zh-CN';
        await page.keyboard.press('Enter');
        await page.waitForFunction(lang=>document.documentElement.lang===lang &&
          document.activeElement?.dataset.focusKey,expectedLanguage);
      } else if(/^(Arrow|Enter|Escape)/.test(action)) await page.keyboard.press(action);
      else for(const phase of ['pressed','released']) await page.evaluate(data=>
        window.chrome.webview.dispatchEvent(new MessageEvent('message',{data})),
        {type:'host.input',version:1,sequence:++sequence,command:action,phase,source:'gamepad',timestamp:Date.now()});
      if(action==='Enter' && origin==='guide:search') await page.locator(id==='search'?'[data-search-results]':'[data-focus-key="search-retry"]').waitFor();
      if(action==='Enter' && origin==='auth:retry'){
        // Like initial bootstrap, the new shell mounts after async catalog requests.
        // Start the settle interval on mount, not while the retry is still loading.
        await page.locator('.tv-shell').waitFor();
      }
      const openingLogin=origin?.startsWith('server:') && expected.startsWith('auth:');
      if(openingLogin) await page.locator('.server-stage .login-form').waitFor({state:'attached'});
      if(action==='start' || openingLogin){
        // The server picker delays the login entrance. Wait for finite animations
        // on the focused control's ancestors before sampling its actual visibility.
        await page.waitForFunction(() => !document.getAnimations().some(animation =>
          animation.playState === 'running' && animation.effect?.target?.contains(document.activeElement) &&
          animation.effect.getTiming().iterations !== Infinity));
        if(action==='start' && await page.evaluate(()=>window.readyId)!==0) errors.push('missing-start-ack');
      }
      await page.waitForTimeout(410);
      // Under load a short CSS transition may start after input dispatch.
      // Wait only for the current transition, never repeat the input or poll
      // for a particular target. Keep the animation and return-frame assertions.
      await page.evaluate(async()=>{
        const transitions=document.getAnimations().filter(a=>
          a.playState==='running'&&a.effect?.getComputedTiming().endTime<=600);
        if(transitions.length) await Promise.race([
          Promise.allSettled(transitions.map(a=>a.finished)),new Promise(resolve=>setTimeout(resolve,650))]);
      });
      const snapshot=await page.evaluate(collectFocus);
      const issues=inspect(snapshot,expected);
      if(id==='settings'){
        const suffix=width===1920?'':'-'+width;
        if(expected==='guide:settings' && origin==='guide:search'){
          if(!await page.locator('[data-focus-key="guide:logout"] .server-planet').isVisible())
            issues.push('hidden-server-icon');
          await page.screenshot({path:join(dir,'settings-entry'+suffix+'.png')});
        }
        if(expected==='settings:hdr' && action==='moveDown')
          await page.screenshot({path:join(dir,'settings-panel'+suffix+'.png')});
        if(expected==='settings:sdr' && action==='Enter'){
          const values=await page.locator('[role=slider]').evaluateAll(nodes=>nodes.map(n=>n.getAttribute('aria-valuenow')));
          const saved=await page.evaluate(()=>window.audioDefaults);
          if(values.join(',')!==(saved?'5,120':'0,125')) issues.push('incorrect-delay-settings');
        }
        if(action==='accept' && !await page.evaluate(()=>window.audioDefaults?.sdrMs===5 && window.audioDefaults?.hdrMs===120))
          issues.push('incorrect-delay-save');
      }
      // This fixture is an Xbox host. Text entry belongs to the native editor.
      if(id==='login' && expected==='auth:password' && !await page.evaluate(()=>{
        const fields=document.querySelectorAll('[id^="noira-auth:password--"]');
        const input=fields[0];
        return fields.length===1 && document.activeElement===input && input.type==='password' &&
          input.readOnly;
      })) issues.push('password-control-ownership');
      if(action==='Enter' && expected==='route:save' &&
        !await page.evaluate(()=>document.querySelector('.route-editor [role=alert]')?.textContent.endsWith('http://alternate.test:8096')))
        issues.push('missing-route-confirmation');
      if(deck && action==='accept' && !await page.evaluate(()=>!window.browseRoot.isConnected &&
          document.querySelectorAll('main').length===1 && window.pageY()===0))
        issues.push('details-viewport-not-isolated');
      if(deck && action==='back'){
        const retained=await page.evaluate(()=>{
          const same=window.browseRoot===document.querySelector('main');
          delete window.browseRoot;
          return same;
        });
        if(retained===release) issues.push(release?'pressure-did-not-release':'lost-retained-page');
      }
      if(returning){
        const prior=id==='viewport-deep'?trace.find(step=>step.active===expected && step.action==='ArrowUp'):
          trace.findLast(step=>step.active===expected);
        snapshot.returnFrames=await page.evaluate(()=>{
          cancelAnimationFrame(window.returnFrame);
          return window.returnFrames;
        });
        const before=[prior.viewport.scrollY,prior.bounds.top,prior.bounds.left];
        if(id==='viewport-deep' && (before[0]<width*9/16 || snapshot.viewport.scrollY!==before[0]))
          issues.push('accumulated-deep-scroll');
        if(id==='viewport-reflow'){
          if(snapshot.rows.some(r=>r.scope==='home-row:resume') ||
            snapshot.viewport.scrollY>=prior.viewport.scrollY) issues.push('return-reflow-not-exercised');
          // A removed row must change page scroll, not the card's screen position.
          before[0]=snapshot.viewport.scrollY;
        }
        if(!snapshot.returnFrames.length || [...snapshot.returnFrames,
          [snapshot.viewport.scrollY,snapshot.bounds.top,snapshot.bounds.left]]
          .some(frame=>frame.some((n,i)=>Math.abs(n-before[i])>1))) issues.push('return-viewport-drift');
        if((id==='viewport-stack' || prior.action==='ArrowUp') && !before[0]) issues.push('return-offset-not-exercised');
      }
      if(returnToProfile && !(await page.locator('.details-page .credits-panel .credits-intro').isVisible()))
        issues.push('missing-cast-profile-after-biography');
      if(returnToCards){
        snapshot.returnArt=await page.evaluate(()=>window.returnArt);
        if(!snapshot.returnArt || snapshot.returnArt.total<(id==='library'?11:2) ||
            snapshot.returnArt.missing.length) issues.push('first-frame-artwork');
      }
      if(expected===origin && trace.at(-1)?.grid.length && /^(Arrow|move)(Left|Right)$/.test(action) &&
        snapshot.viewport.scrollY!==trace.at(-1).viewport.scrollY) issues.push('grid-edge-scrolled');
      if(trackScroll){
        snapshot.scrollSteps=await page.evaluate(()=>{
          cancelAnimationFrame(window.scrollFrame);
          if(window.scrollSteps.at(-1)!==window.pageY()) window.scrollSteps.push(window.pageY());
          return window.scrollSteps;
        });
        if(snapshot.scrollSteps.length>2) issues.push('multiple-scroll-steps');
        const destination=snapshot.viewport.focusBounds;
        const paint=snapshot.viewport.paint;
        if(!destination || Math.abs(destination.top-paint.top)>1 ||
            Math.abs(destination.bottom-paint.bottom)>1) issues.push('incorrect-focus-bounds');
      }
      if(id==='latest-series' && expected==='choice:1' &&
          (fixture.opened.at(-1)!=='id0' || !await page.locator('.details-choice[aria-pressed=true]').innerText().then(t=>t.includes('S1 E1'))))
        issues.push('latest-wrong-episode');
      if((id==='latest-series'||id==='latest-wrap') && expected===latestShow){
        const pass=await page.locator('.media-card[data-focused=true]').evaluate(card=>{
          const neighbor=card.nextElementSibling ?? card.previousElementSibling;
          return card.dataset.cardVariant==='poster' && card.offsetWidth===neighbor.offsetWidth &&
            !card.querySelector('button,[tabindex],[data-focus-key]');
        });
        if(!pass) issues.push('latest-not-single-poster');
        if(id==='latest-wrap') await page.screenshot({path:join(dir,'latest-wrap-card.png')});
      }
      if(id==='latest-series' && expected===latestShow){
        const rail=page.locator('[data-row-key="latest"]');
        const card=rail.locator('.media-card[data-focused=true]');
        if(await rail.locator('.media-card').count()!==12 ||
           await card.locator('.media-card__title').innerText()!=='North' ||
           await card.locator('img[data-shape=poster][data-art-path*="/show/Images/Primary"]').count()!==1 ||
           await card.locator('.media-card__artwork').evaluate(el=>getComputedStyle(el).boxShadow)!=='none')
          issues.push('latest-series-card');
        if(action==='start') await page.screenshot({path:join(dir,'latest-series-card.png')});
      }
      if(id==='library-forbidden' && expected==='library-retry:movies' && (
         fixture.requests.library!==1 || await page.locator('[role=alert]').innerText()!=='服务器拒绝访问，请检查账户权限。'))
        issues.push('permission-recovery');
      if((id==='login-language'||id==='language') && expected.startsWith('choice:')){
        const en=expectedLanguage==='en-US';
        const dialog=page.locator('[role=dialog]');
        const picker=await dialog.getAttribute('aria-label')===(en?'Language':'语言');
        if(picker){
          const selected=dialog.locator('[aria-pressed=true]');
          if(await selected.count()!==1 || await selected.innerText()!==(en?'English':'简体中文') ||
             await dialog.locator('.details-choice').count()!==2 || await page.locator('html').getAttribute('lang')!==expectedLanguage)
            issues.push('wrong-language-selection');
          if(id==='login-language' && action==='moveDown')
            await page.screenshot({path:join(dir,'language-picker.png')});
        } else if(id==='login-language'|| (expected==='choice:1' &&
          await page.locator('[data-focus-key="choice:1"]').innerText()!==(en?'Language · English':'语言 · 简体中文')))
          issues.push('wrong-language-action');
      }
      if(id==='language'){
        const en=expectedLanguage==='en-US';
        snapshot.locale=await page.locator('html').getAttribute('lang');
        if(snapshot.locale!==expectedLanguage) issues.push('wrong-document-language');
        if(expected===resume(0) && (
          await page.locator('.guide').getAttribute('aria-label')!==(en?'Guide':'主导航') ||
          await page.locator('[data-focus-key="guide:home"]').innerText()!==(en?'Home':'首页') ||
          await page.locator('.media-card[data-focused=true]').getAttribute('aria-label')!==(en?'Resume Movie 0':'继续播放 Movie 0') ||
          await page.locator('[data-focus-key="home-card:latest:media:id0"]').getAttribute('aria-label')!==(en?'Open Movie 0':'打开 Movie 0')
        )) issues.push('wrong-home-language');
      }
      if((id==='server-single' && action==='start') || (id==='servers' && action==='Enter' && expected==='server:select')){
        const orbit=await page.evaluate(()=>{
          const node=s=>document.querySelector(s);
          const rect=s=>node(s).getBoundingClientRect();
          const size=s=>parseFloat(getComputedStyle(node(s)).fontSize);
          const tv=node('.app-root').dataset.device==='xbox';
          const scale=innerWidth/1920;
          const mark=rect('.server-stage .launch-mark'), title=rect('.orbit-ui h1');
          const unit=size('.app-root');
          return {
            brand:Math.abs(mark.width/size('.server-stage .login-brand span:last-child')-2.05)<.025 &&
              mark.bottom<title.top,
            typography:tv ? size('.orbit-switch strong')>=25*scale && size('.orbit-preview')>=22*scale :
              size('.orbit-ui h1')<=1.78*unit+.1 && size('.orbit-switch strong')<=unit+.1,
            caption:rect('.orbit-body.selected').bottom<rect('.orbit-preview').top && (
              node('.orbit-route') ? rect('.orbit-switch').bottom<=rect('.orbit-route').top &&
                rect('.orbit-route').right<=rect('.orbit-more').left :
                rect('.orbit-switch').right<=rect('.orbit-more').left),
            safe:rect('.orbit-foot').bottom<=innerHeight*.95+1,
          };
        });
        for(const [rule,ok] of Object.entries(orbit)) if(!ok) issues.push('server-orbit-'+rule);
      }
      if(id==='servers' && (expected==='route:url' || expected==='server:routes' || (action==='Enter' && origin==='guide:logout'))){
        const state=expected==='route:url'?'edit':expected==='server:routes'?'orbit':'home';
        await page.screenshot({path:join(dir,'server-routes-'+state+'.png')});
      }
      if(id==='server-single' && action==='start'){
        const layout=await page.evaluate(()=>{
          const box=selector=>document.querySelector(selector).getBoundingClientRect();
          const star=box('.orbit-body.selected .server-planet'), name=box('.orbit-switch strong');
          const login=box('.orbit-switch'), add=box('.orbit-add');
          return star.width>=innerHeight*.075 && star.width<=innerHeight*.10 &&
            Math.abs(star.x+star.width/2+add.x+add.width/2-innerWidth)<innerWidth*.05 &&
            star.right<add.left && Math.abs(star.y+star.height/2-(add.y+add.height/2))<innerHeight*.03 &&
            name.top>star.bottom && login.top<=name.top && login.bottom<innerHeight*.80;
        });
        if(!layout) issues.push('single-server-density');
      }
      if(id==='expired-session' && action==='start' &&
          (await page.locator('[data-focus-key="auth:server-url"]').inputValue()!=='media.test' ||
           await page.locator('[data-focus-key="auth:username"]').inputValue()!=='me' ||
           await page.locator('[data-focus-key="auth:password"]').inputValue()!=='' ||
           await page.locator('[role=alert]').innerText()!=='登录已过期，请重新登录。')) issues.push('sign-in-recovery');
      if(id==='login-store-en' && action==='start' &&
          (await page.locator('h1').innerText()!=='Connect to Emby' ||
           !await page.locator('[data-focus-key="auth:http"]').isEnabled() ||
           await page.locator('.login-protocol[aria-pressed=true]').innerText()!=='HTTPS')) issues.push('store-login');
      if(id==='login-store-en' && action==='Enter' &&
          await page.locator('.login-protocol[aria-pressed=true]').innerText()!=='HTTP') issues.push('store-http');
      if(id==='login-language' && expected==='auth:language' && action==='Enter' &&
          (await page.evaluate(()=>sessionStorage.getItem('hostLanguage'))!==expectedLanguage ||
           await page.locator('h1').innerText()!==(expectedLanguage==='en-US'?'Connect to Emby':'连接服务器') ||
           await page.locator('.login-protocol[aria-pressed=true]').innerText()!==(expectedLanguage==='en-US'?'HTTPS':'HTTP')))
        issues.push('login-language-state');
      if(id==='episodes' && expected==='details-action:episodes' &&
          await page.locator('[data-focus-key="details-action:episodes"]').innerText()!=='Episodes') issues.push('episodes-language');
      if(id==='episodes' && expected===showCard){
        const card=page.locator('.media-card[data-focused=true]');
        const first=action==='start';
        snapshot.episode=await card.getAttribute('data-item-id');
        snapshot.progress=await card.locator('[role=progressbar]').getAttribute('aria-valuenow',{timeout:1000});
        if(await card.locator('.media-card__title').innerText()!=='North' ||
          snapshot.episode!==(first?'id0':'id1') || snapshot.progress!==(first?'3':'25') ||
          await card.locator('.media-card__metadata').innerText()!==(first?'S1 E1 · Day':'S2 E1 · Night'))
          issues.push('episode-metadata');
      }
      if(id==='server-single' && expected==='auth:password'){
        if(await page.locator('.renewal-address [aria-readonly=true][aria-disabled=true]').count()!==1 ||
          await page.locator('[data-focus-key="auth:server-url"]').count()) issues.push('renewal-address-editable');
      }
      if(['guide:home','guide:libraries','guide:favorites'].includes(expected)){
        const current=await page.locator('.guide [aria-current=page]').getAttribute('data-focus-key');
        if(current!==expected) issues.push('tab-not-selected');
        if(expected==='guide:home' && id==='details-menu'){
          if(!await page.locator('.details-page').isVisible() ||
            !await page.locator('.guide[aria-expanded=true]').isVisible()) issues.push('details-menu-not-rendered');
        } else if(expected==='guide:home' && id==='home-error') {
          if(!snapshot.scopes.includes('home-recovery')) issues.push('no-home-retry');
        } else if(expected==='guide:home' && !snapshot.rows.some(row=>row.scope==='home-row:resume')) issues.push('home-not-rendered');
        if(expected==='guide:libraries' && id==='library-error'){
          if(!snapshot.scopes.includes('library-recovery:movies')) issues.push('no-library-retry');
        } else if(expected==='guide:libraries' && (id==='tab-history' || id==='library')){
          if(!snapshot.scopes.includes('library-grid:movies')) issues.push('lost-library-route');
        } else if(expected==='guide:libraries' && (snapshot.rows.length!==1 ||
          snapshot.rows[0].scope!=='home-row:libraries')) issues.push('library-tab-not-rendered');
        if(expected==='guide:favorites' && !await page.locator('.favorites-page').isVisible()) issues.push('favorites-not-rendered');
      }
      if(projected && snapshot.active!==projected) issues.push('geometry-mismatch');
      if(id==='scrolled-return' && action==='Escape'){
        const prior=trace.at(-2);
        if(!(prior.scrollLeft>0) || !Number.isFinite(snapshot.scrollLeft) ||
          Math.abs(prior.scrollLeft-snapshot.scrollLeft)>1) issues.push('lost-scroll-position');
      }
      if(id==='generated-grid' && action==='Enter'){
        if(snapshot.grid.length<2 || snapshot.grid[0].items.length<=snapshot.grid.at(-1).items.length)
          throw Error('missing short grid row');
        path.push(['ArrowLeft']);
        for(let i=1;i<snapshot.grid.length;i++) path.push(['ArrowDown'],['ArrowLeft']);
        for(let i=1;i<snapshot.grid.length;i++) path.push(['ArrowUp']);
        for(let i=1;i<snapshot.grid[0].items.length;i++) path.push(['ArrowRight']);
        for(let i=2;i<snapshot.grid.length;i++) path.push(['ArrowDown']);
        path.push(['ArrowRight'],['ArrowDown'],['ArrowUp'],['ArrowLeft']);
      }
      if(id==='generated-rails' && action==='start'){
        const count=snapshot.rows.length;
        if(count<2) throw Error('missing rails');
        for(let i=0;i<count;i++) path.push(['ArrowDown']);
        for(let i=1;i<count;i++) path.push(['ArrowUp']);
      }
      if(action==='Enter' && origin==='guide:home' && fixture.loads()<2) issues.push('no-refresh');
      if(id==='tab-cache' || id==='tab-history'){
        snapshot.requests={...fixture.requests};
        if((action==='Escape' || action==='back') && Object.values(fixture.requests).some(n=>n!==1)) issues.push('tab-refetch');
      }
      if(expected===play){
        const target=detailsId;
        if(target!==fixture.opened.at(-1) ||
          await page.locator('#details-title').textContent()!==(['episodes','latest-series'].includes(id)?'North':'Movie '+target?.slice(2)))
          issues.push('wrong-details-item');
        if(id==='episodes' && await page.locator('.details-original').last().textContent()!==
          (target==='id0'?'S1 E1 · Day':'S2 E1 · Night')) issues.push('wrong-episode');
      }
      if(snapshot.active!==expected){
        await page.waitForTimeout(700);
        snapshot.afterSettle=(await page.evaluate(collectFocus)).active;
      }
      trace.push({action,expected,projected,opened:fixture.opened.at(-1),...snapshot,issues});
      if(issues.length) errors.push(...issues);
      if(snapshot.active!==expected) break;
    }
  } catch(e){errors.push(e.message.slice(0,250));}
  finally{
    append?.();
    if(errors.length) await captureFailure(page,id,errors);
    await page.close();
  }
  if(id==='generated-rails') for(const action of ['ArrowDown','ArrowUp']){
    if(!trace.some(step=>step.action===action && step.scrollSteps?.length>1)) errors.push('no-scroll-exercised:'+action);
  }
  cases.push({id:width===1920?id:id+'-'+width,errors:[...new Set(errors)],trace});
}
try{
  browser=await chromium.launch(process.env.NOIRA_CHROMIUM?{executablePath:process.env.NOIRA_CHROMIUM}:{channel:'msedge'});
  const queue=Object.entries({...paths,'generated-rails':[['start',resume(0)]],
    'generated-grid':[tab,['Enter',grid(0)]]});
  queue.push(['server-single',paths['server-single'],3840]);
  queue.push(['settings',[...settings,['Enter','settings:sdr'],['moveDown','settings:hdr'],['back','guide:settings']],800]);
  // Edit an existing route with a scrollable form. The focused button must fit
  // inside the form itself, including on the way back from the last action.
  queue.push(['servers',[...routeList,['Enter','route:url'],['ArrowDown','route:https'],
    ['ArrowLeft','route:http'],['Enter','route:http'],
    ['ArrowDown','route:name'],['ArrowDown','route:save'],['Enter','route:save'],
    ['ArrowDown','route:cancel'],['ArrowDown','route:delete'],['ArrowUp','route:cancel'],['ArrowUp','route:save'],
    ['ArrowUp','route:name'],['ArrowUp','route:port'],['ArrowUp','route:url']],960]);
  queue.push(['viewport-return',paths['viewport-return'],1280]);
  const deepCard='home-card:latest%3Amovies4:media:id1';
  queue.push(['viewport-deep',[...Array.from({length:9},()=>['ArrowDown']),['ArrowUp',deepCard],
    ['accept',play],['back',deepCard],['accept',play],['back',deepCard],['ArrowRight']],960]);
  for(const width of [960,1280,3840]) queue.push(['generated-rails',[['start',resume(0)]],width]);
  await Promise.all(Array.from({length:3},async()=>{while(queue.length) await exercise(queue.shift());}));
  handoff=await blockedDomFocus();
  tabPerformance=await measureTabs(browser,server.resolvedUrls.local[0],mount,
    {measure:process.env.NOIRA_PERF_SAMPLE==='1'});
} finally {await browser?.close();await server.close();}
const missing=regions.filter(([name,,id])=>!cases.find(c=>c.id===id)?.trace.some(step=>
  step.issues.length===0 && (region(step.scope)?.[0]===name ||
    (step.action==='append' && step.scopes.some(key=>region(key)?.[0]===name))))).map(([name])=>name);
const roles=coverage(cases);
for(const id of roles.untestedLeftEdges) missing.push('first-column-left:'+id);
const failures=cases.filter(c=>c.errors.length).map(({id,errors,trace})=>{
  const {action,expected,active}=trace.find(t=>t.issues.length)??{};
  return {id,errors,action,expected,active};
});
if(handoff?.status!=='pass') failures.push({id:'host-handoff',errors:[handoff?.error??'not-run']});
if(tabPerformance?.status!=='pass') failures.push({id:'tab-behavior',errors:tabPerformance?.errors??['not-run']});
const projections=cases.flatMap(c=>c.trace).filter(t=>t.projected).length;
if(!projections) missing.push('rail-geometry');
const status=failures.length?'fail':missing.length || roles.unreached.length || roles.noExit.length?'unverified':'pass';
writeFileSync(join(dir,'focus.json'),JSON.stringify({status,missing,roles,cases,handoff,tabPerformance},null,2));
console.log(JSON.stringify({status,validated:status==='pass',missing,roles,failures,projections,tabs:tabPerformance?.summary,paths:cases.length,
  steps:cases.reduce((n,c)=>n+c.trace.length,0)}));
