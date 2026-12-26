import { spawn, execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync, existsSync, statSync, openSync, readSync, closeSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as sleep } from 'node:timers/promises';
import { once } from 'node:events';

export const lab = fileURLToPath(new URL('../../.private/emby/', import.meta.url));
export const configPath = join(lab, 'lab.local.json');
const version = '4.10.3.0';
const ps = (cwd,script) => execFileSync('pwsh.exe', ['-NoProfile','-NonInteractive','-Command',script],
  {cwd, encoding:'utf8', windowsHide:true, stdio:'pipe', timeout:15000}).trim();

function readPassword(root, file) {
  const password=ps(root,'$s=Get-Content -Raw '+file+'; [Net.NetworkCredential]::new("",(ConvertTo-SecureString $s.Trim())).Password');
  if(!/^[A-F0-9]{64}$/.test(password)) throw Error('invalid-secret');
  return password;
}

function prepare(root, port, initialize) {
  const file = join(root, 'data/config/system.xml');
  if (!Number.isInteger(port) || port<1024 || port>65534) throw Error('invalid-port');
  if (!existsSync(file) && initialize) writeFileSync(file, [
    '<ServerConfiguration>',
    '<ServerName>NoiraLab</ServerName><IsPortAuthorized>true</IsPortAuthorized>',
    '<RunAtStartup>false</RunAtStartup><AutoRunWebApp>false</AutoRunWebApp>',
    '<EnableAutoUpdate>false</EnableAutoUpdate><EnableUPnP>false</EnableUPnP>',
    '<EnableRemoteAccess>false</EnableRemoteAccess><EnableHttps>false</EnableHttps>',
    '<LocalNetworkAddresses><string>127.0.0.1</string></LocalNetworkAddresses>',
    '<LocalNetworkSubnets><string>127.0.0.1/32</string></LocalNetworkSubnets>',
    '<HttpServerPortNumber>'+port+'</HttpServerPortNumber><HttpsPortNumber>'+(port+1)+'</HttpsPortNumber>',
    '</ServerConfiguration>'
  ].join('\n'), {flag:'wx'});
  const xml = readFileSync(file,'utf8');
  if (!['IsPortAuthorized>true','EnableUPnP>false','EnableRemoteAccess>false','EnableAutoUpdate>false',
    'HttpServerPortNumber>'+port, 'string>127.0.0.1/32'].every(pair=>{
      const [key,value]=pair.split('>');
      return xml.includes('<'+key+'>'+value+'</'+key+'>');
    })) throw Error('unexpected-server-config');
  const ready = xml.includes('<IsStartupWizardCompleted>true</IsStartupWizardCompleted>');
  if (!ready && !initialize) throw Error('setup-required');
  return ready;
}

export function seekLab(session) {
  if (typeof session!=='string'||!/^seek-[a-f0-9]{32}$/.test(session)) throw Error('invalid-seek-session');
  return join(lab,'../integration',session);
}

export async function ensureLibraries(api, movies, media) {
  const folders=await api('/Library/VirtualFolders');
  async function ensureLibrary(name, type, path) {
    const existing=folders.find(f=>f.Name===name);
    if(existing) {
      if(existing.CollectionType?.toLowerCase()!==type || existing.Locations?.length!==1 ||
         existing.Locations[0].toLowerCase()!==path.toLowerCase()) throw Error('unexpected-library');
      return;
    }
    await api('/Library/VirtualFolders?Name='+name+'&CollectionType='+type+'&RefreshLibrary=true',{
      LibraryOptions:{PathInfos:[{Path:path}],EnableRealtimeMonitor:false,EnableInternetProviders:false,
        SaveLocalMetadata:false,DownloadImagesInAdvance:false}
    });
  }
  if(media) await ensureLibrary('NoiraLab','homevideos',media);
  await ensureLibrary('NoiraMovies','movies',movies);
}

export async function withServer(config, action, initialize=false, seekSession, {appLogin=false}={}) {
  const root = seekSession ? seekLab(seekSession) : lab;
  const {port,sample} = config;
  if (config.version!==version || !/^[A-F0-9]{64}$/.test(sample)) throw Error('invalid-pin');
  const media = join(root,'media'), movies = join(root,'movies');
  const file = join(seekSession ? movies : media,sample+'.mkv');
  const size = statSync(file).size;
  const ready = prepare(root, port, initialize);
  if(ps(root,'[Net.NetworkInformation.IPGlobalProperties]::GetIPGlobalProperties().GetActiveTcpListeners().Port -contains '+port)!=='False')
    throw Error('emby-port-in-use');
  const exe = join(process.env.LOCALAPPDATA,'NoiraEmbyLab',version,'system/EmbyServer.exe');
  const base = 'http://127.0.0.1:'+port+'/emby';
  const headers = {'X-Emby-Authorization':'MediaBrowser Client="NoiraLab", Device="Windows", DeviceId="noira-lab", Version="1"'};
  let stage='launch', verified=false;
  const child=spawn(exe,['-programdata',join(root,'data'),'-service','-noautoupdate','-nowebclient'],
    {windowsHide:true,stdio:'ignore'});
  const stop=()=>{ if(child.exitCode===null) child.kill(); };
  process.once('exit',stop);
  const closed=once(child,'close').catch(()=>{});
  const api=async (path, body) => {
    const r=await fetch(base+path,{headers:{...headers,'Content-Type':'application/json'},
      method:body?'POST':'GET',body:body && JSON.stringify(body),redirect:'error',signal:AbortSignal.timeout(8000)});
    if(!r.ok) throw Error('http-'+r.status);
    const text=await r.text();
    return text ? JSON.parse(text) : null;
  };
  try {
    let server;
    for(let i=0;i<120 && child.exitCode===null;i++) {
      await sleep(300);
      server=await api('/System/Info/Public').catch(()=>null);
      if(server) break;
    }
    if(server?.ServerName!=='NoiraLab' || server.Version!==version || !child.pid ||
       ps(root,'Get-NetTCPConnection -State Listen -LocalPort '+port+' | Select-Object -ExpandProperty OwningProcess')!==String(child.pid))
      throw Error('wrong-instance');
    verified=true;
    stage='credential';
    const password=readPassword(root,'password.dpapi');
    // The isolated seek fixture always signs in with its own non-admin viewer.
    const credentials = seekSession ? {username:'NoiraXbox',password:readPassword(root,'viewer.dpapi')} :
      appLogin && !initialize ? {username:'NoiraLab',password} : undefined;
    if(!ready) {
      stage='wizard';
      await api('/Startup/User',{Name:'NoiraLab',Password:password});
      await api('/Startup/RemoteAccess',{EnableAutomaticPortMapping:false,EnableRemoteAccess:false});
      await api('/Startup/Complete',{});
    }
    stage='login';
    const login=await api('/Users/AuthenticateByName',{Username:'NoiraLab',Pw:password});
    if(!login?.AccessToken) throw Error('missing-session');
    headers['X-Emby-Token']=login.AccessToken;
    stage='library';
    mkdirSync(movies,{recursive:true});
    await ensureLibraries(api, movies, seekSession ? null : media);
    stage='scan';
    if(initialize) await api('/Library/Refresh',{});
    let item;
    for(let i=0;i<(initialize?90:5);i++) {
      const result=await api('/Items?Recursive=true&Fields=Path&IncludeItemTypes='+(seekSession?'Movie':'Video')+'&SearchTerm='+sample);
      item=result.Items.find(x=>x.Path?.toLowerCase()===file.toLowerCase());
      if(item) break;
      await sleep(500);
    }
    if(!item || !/^\d+$/.test(item.Id)) throw Error('missing-sample');
    const url=base+'/Videos/'+item.Id+'/stream.mkv?Static=true';
    stage='range';
    const probe=await fetch(url,{headers:{...headers,Range:'bytes=0-4095'},redirect:'error',signal:AbortSignal.timeout(10000)});
    if(probe.status!==206 || probe.headers.get('content-range')!=='bytes 0-4095/'+size) {
      await probe.body?.cancel();
      throw Error('http-'+probe.status);
    }
    const chunk=Buffer.from(await probe.arrayBuffer());
    const prefix=Buffer.alloc(4096), fd=openSync(file,'r');
    try {
      if(readSync(fd,prefix)!==prefix.length || !chunk.equals(prefix)) throw Error('bad-range');
    } finally { closeSync(fd); }
    stage='playback';
    return await action({url,headers,size,file,version,api,base,login,movies},credentials);
  } catch(e) {
    if(stage==='playback') throw e;
    throw Error('emby-'+stage+(/^http-\d+$/.test(e.message)?'-'+e.message:''));
  } finally {
    if(verified && headers['X-Emby-Token'] && child.exitCode===null) {
      await api('/System/Shutdown',{}).catch(()=>{});
      await Promise.race([closed,sleep(8000,null,{ref:false})]);
    }
    stop();
    await closed;
    process.off('exit',stop);
  }
}

if(import.meta.main && process.argv[2]==='--initialize') {
  await withServer(JSON.parse(readFileSync(configPath)),()=>console.log('Emby login and static Range OK'),true);
}
