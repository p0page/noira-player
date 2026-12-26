import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {readFileSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';

export function plan(keys,rate,deep=62) {
  assert(rate>0 && Number.isInteger(deep) && deep>8 && deep<=250);
  const candidates=keys.filter((t,i)=>t>=8 && t<84 && (keys[i+1]-t)*rate>deep+2);
  // Use each GOP twice. Alternate which offset is tested first.
  const selected=[];
  for(const preferred of [16,34,55,73]){
    const remaining=candidates.filter(k=>k>=(selected.at(-1)??0)+7 && k<=preferred+10);
    assert(remaining.length,'No sufficiently long, separated GOP. Choose another clip or depth.');
    selected.push(remaining.sort((a,b)=>Math.abs(a-preferred)-Math.abs(b-preferred))[0]);
  }
  return [0,1].flatMap(pass=>selected.map((key,index)=>{
    const depth=(index+pass)%2 ? deep : 8;
    // Existing renderer skips frames earlier than target minus 50 ms.
    return {key,depth,target:Math.round((key+(depth+1)/rate)*1e7)};
  }));
}

if(import.meta.main){
  const [work]=process.argv.slice(2);
  const items=JSON.parse(readFileSync(join(work,'samples.json')));
  for(const sample of items){
    const file=join(work,'.private','emby','movies',sample.hash+'.mkv');
    const probe=JSON.parse(execFileSync('ffprobe',['-v','error','-select_streams','v:0','-show_entries',
      'packet=pts_time,flags:stream=codec_name,width,height,avg_frame_rate,color_transfer:stream_side_data=dv_profile:format=start_time,duration',
      '-of','json',file],{maxBuffer:16e6}));
    const stream=probe.streams[0];
    const [n,d]=stream.avg_frame_rate.split('/').map(Number);
    const keys=probe.packets.filter(p=>p.flags.includes('K')).map(p=>p.pts_time-probe.format.start_time);
    assert(+probe.format.duration>100);
    sample.codec=stream.codec_name;
    sample.rate=n/d;
    sample.width=stream.width;
    sample.height=stream.height;
    sample.profile=stream.side_data_list?.find(v=>v.dv_profile)?.dv_profile??0;
    sample.pq=stream.color_transfer==='smpte2084';
    console.log(sample.label, sample.codec, sample.profile, sample.rate.toFixed(3));
    sample.plan=plan(keys,sample.rate,sample.deep);
  }
  writeFileSync(join(work,'plans.json'),JSON.stringify(items,null,2));
}
