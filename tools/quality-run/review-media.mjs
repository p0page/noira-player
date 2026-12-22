// Generate a separate, local Emby catalog for Store review. No account, server or upload.
import {execFileSync} from 'node:child_process';
import {mkdtempSync, mkdirSync, writeFileSync, readFileSync} from 'node:fs';
import {join, resolve} from 'node:path';
import assert from 'node:assert/strict';
import {digest} from '../harness/identity.mjs';

const parent=resolve('artifacts/store');
mkdirSync(parent,{recursive:true});
const out=mkdtempSync(join(parent,'review-media-'));
console.log(out);
const contents=[];
const write=(path,body)=>writeFileSync(path,body,{encoding:'utf8',flag:'wx'});
function make(directory,title,seconds,episode){
  mkdirSync(directory,{recursive:true});
  const name=join(directory,title);
  const video=name+'.mp4';
  const filter='testsrc2=s=960x540:rate=24:duration='+seconds+
    ",drawbox=y=0:w=iw:h=86:color=0x101020:t=fill,drawtext=font=Arial:fontsize=28:fontcolor=white:x=24:y=28:text='"+
    title+"     /     %{n}'";
  const tone=hz=>'sine=frequency='+hz+':sample_rate=48000:duration='+seconds+
    ',volume=0.25,tremolo=f=1:d=0.85';
  execFileSync('ffmpeg',['-v','error','-nostdin','-n',
    '-f','lavfi','-i',filter,'-f','lavfi','-i',tone(440),'-f','lavfi','-i',tone(660),
    '-map','0:v','-map','1:a','-map','2:a','-c:v','libx264','-preset','veryfast','-crf','30',
    '-threads','4','-pix_fmt','yuv420p','-g','48','-c:a','aac','-ac','2','-b:a','80k',
    '-metadata','title='+title,'-metadata:s:a:0','language=eng','-metadata:s:a:1','language=zho',
    '-disposition:a:0','default','-disposition:a:1','0','-movflags','+faststart',video],{timeout:300000});
  const {streams,format}=JSON.parse(execFileSync('ffprobe',['-v','error','-of','json',
    '-show_entries','format=duration:stream=codec_name,channels:stream_tags=language',video]));
  assert.deepEqual(streams.map(s=>s.codec_name),['h264','aac','aac']);
  assert.ok(streams.slice(1).every(s=>s.channels===2));
  assert.ok(Math.abs(Number(format.duration)-seconds)<.1);
  execFileSync('ffmpeg',['-nostdin','-v','error','-xerror','-i',video,'-map','0','-f','null','-'],{timeout:120000});
  const kind=episode?'episodedetails':'movie';
  write(name+'.nfo','<'+kind+'><title>'+title+'</title><plot>Noira synthetic motion and audio check.</plot>'+
    (episode?'<season>'+episode.season+'</season><episode>'+episode.number+'</episode>':'')+'</'+kind+'>\n');
  const time=t=>new Date(t*1000).toISOString().slice(11,19)+',000';
  for(const [lang,label] of [['eng','Noira playback test'],['chi','Noira 播放测试']]){
    let body='';
    for(let t=0;t<seconds;t+=5)body+=(t/5+1)+'\n'+time(t)+' --> '+time(t+4)+'\n'+label+' · '+t+' s\n\n';
    write(name+'.'+lang+'.srt',body);
    assert.equal(readFileSync(name+'.'+lang+'.srt','utf8'),body);
  }
  contents.push({title,seconds,sha256:digest(readFileSync(video))});
  console.log('Verified',title,seconds);
}
make(join(out,'Movies','Noira Motion'),'Noira Motion',360);
const series=join(out,'Series','Noira Signals');
mkdirSync(series,{recursive:true});
write(join(series,'tvshow.nfo'),'<tvshow><title>Noira Signals</title><plot>Synthetic playback checks in two seasons.</plot></tvshow>\n');
for(const season of [1,2])for(const number of [1,2])
  make(join(series,'Season 0'+season),'Noira Signals S0'+season+'E0'+number,45,{season,number});
write(join(out,'manifest.json'),JSON.stringify({synthetic:true,contents},null,2)+'\n');
write(join(out,'README.txt'),[
  'Noira review media · offline synthetic test patterns and soft tones',
  'Only generated signals and text. No third-party movies, music, accounts or server data.',
  'Use a separate review server and a non-admin account. Add Movies and Series as separate libraries.',
  'Prefer local NFO metadata. Disable internet metadata and artwork lookup for these libraries.',
  'Allow only playback in these two libraries. Check that both tracks and subtitle files appear.',
  'Play Noira Motion for one minute and stop to prepare a resume item. Adjust server resume thresholds if necessary.',
  'Provide credentials only in the private certification notes. Never share a personal library.'
].join('\r\n')+'\r\n');
