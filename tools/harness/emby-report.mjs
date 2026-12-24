import {writeFileSync} from 'node:fs';
import {join} from 'node:path';
import { loadRun, statistics } from './emby-compare.mjs';

export function report(run) {
const {folder,lab,evidence}=loadRun(run);
writeFileSync(join(folder,'statistics.json'),JSON.stringify({reference:run,...statistics(lab)},null,2));
const data=lab.attempts.map((a,i)=>{
  const {trace,playback,openMs,profile}=evidence[i];
  return {...a,profile,trace,openMs:openMs??0,samples:playback.samples,buffers:playback.buffers};
});
const html=String.raw`<!doctype html><html lang="zh"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Noira · 本地 Emby 播放对照</title>
<style>
body{background:#101823;color:#e6eef4;margin:4vh auto;padding:0 4vw;max-width:1150px;font:15px/1.7 'Segoe UI','Microsoft Yahei',sans-serif}
h1{margin:0;font-size:30px} small,p,th{color:#a4b8c7}b{color:#65e0b8}main{background:#172433;border:1px solid #334559;border-radius:12px;overflow:auto;padding:16px 24px}
table{width:100%;border-collapse:collapse;font-variant-numeric:tabular-nums;text-align:right;white-space:nowrap}td,th{padding:7px;border-bottom:1px solid #304155}th:first-child,td:first-child{text-align:left}
tr.active,tr:hover{background:#263e54}button{font:inherit;border:none;background:none;color:inherit;cursor:pointer}tr{cursor:pointer}
.fail{color:#ffa586}.pass{color:#65e0b8}canvas{display:block;width:100%;height:440px;touch-action:none}#info{font-variant-numeric:tabular-nums;min-height:30px}
main>div:first-child{max-height:350px;overflow:auto}th{position:sticky;top:0;background:#172433}
</style>
<small>NOIRA PLAYER　 /　 WINDOWS NATIVE　 /　 EMBY LAB</small><h1>同片播放对照</h1>
<p>点击场景查看时间线，移动指针读取采样。故障组的通过条件允许短时卡顿，要求恢复后音视频继续推进。</p>
<main><div><table><thead><tr><th>轮次 / 读取器 / 场景</th><th>结果</th><th>播放进度 (s)</th><th>已渲染帧</th><th>丢帧</th><th>最大帧间隔 (ms)</th><th>尾部停滞 (s)</th></tr></thead><tbody></tbody></table></div>
<h2 id="title"></h2><div id="info"></div><canvas></canvas><div id="events"></div></main>
<p>蓝色为代理每 250 ms 写入量换算的 Mbps，包含系统预读。绿色为相邻采样间的渲染帧率，黄色为音频时钟相对墙钟的推进倍速。橙色标出事件至下一次写入。文件组从播放图打开计时，其他组从首个请求计时。采样约每 250 ms 一次，音视频时间已按打开时刻近似对齐。无外部屏幕或扬声器采集。</p>
<small>本机诊断　·　不代表整包或 Xbox 验收</small>
<p>紫色表示 Windows 读取器采集的未消费预读量。快照间隔超过 500 ms 时对应帧率和音频留空。空白代表缺少观测。</p>
<script>
const data=DATA_HERE;
const table=document.querySelector('tbody'),can=document.querySelector('canvas'),ctx=can.getContext('2d');
const names={file:'文件直读',clean:'Emby 原流',paced:'固定带宽',disconnect:'按时间断开','cut-replay':'断点重放',dip:'带宽骤降',jitter:'连续抖动',blackout:'暂停供数'};
let selected,series,end;
function select(i){
  selected=data[i];
  [...table.rows].forEach((r,k)=>r.classList.toggle('active',k===i));
  const {samples,trace,openMs,profile,buffers}=selected;
  document.getElementById('title').textContent=table.rows[i].innerText.split('\t')[0]+'　'+(profile.mbps?profile.mbps+' Mbps · '+(profile.latencyMs??0)+' ms':'');
  const events=(trace?.events||[]).map(e=>(e.actualMs/1000).toFixed(3)+' s　'+(e.disconnect?'连接断开，字节偏移 '+e.offset:e.pauseMs?'暂停 '+e.pauseMs+' ms':'带宽改为 '+e.mbps+' Mbps')+'　下一次写入 '+(e.nextWriteMs/1000).toFixed(3)+' s');
  for(const r of trace?.requests.slice(1)||[]) events.push((r.atMs/1000).toFixed(3)+' s　续传偏移 '+r.offset+'　HTTP '+r.status+'　写入 '+r.bytes+' 字节');
  document.getElementById('events').innerText=events.join('\n');
  end=Math.max(1000,Math.ceil(((samples.at(-1)?.ms??0)+openMs)/1000)*1000);
  series=Array.from({length:Math.ceil(end/250)},(_,j)=>{
    const t=j*250+125;
    const k=samples.findIndex(s=>s.ms+openMs>=t);
    const a=samples[k-1],b=samples[k];
    const visible=a&&b&&b.ms-a.ms<=500;
    const buf=buffers.find(row=>row.ms>=t-125 && row.ms<t+125);
    return [trace?(trace.bins250ms[j]||0)/31250:null,visible?1000*(b.frames-a.frames)/(b.ms-a.ms):null,visible?(b.audioTicks-a.audioTicks)/10000/(b.ms-a.ms):null,buf?buf.available/1048576:null];
  });
  draw();
}
function draw(x){
  const w=can.clientWidth,d=devicePixelRatio,h=440;
  can.width=w*d;can.height=h*d;ctx.scale(d,d);ctx.font='13px Segoe UI, Microsoft Yahei';
  const X=t=>72+(w-90)*t/end;
  const labels=['Mbps','FPS','音频 ×','MiB'],colors=['#6cbfff','#65e0b8','#ffcf79','#bba2ff'];
  for(let k=0;k<4;k++){
    const top=17+k*103,scale=Math.max([60,30,1.25,8][k],...series.map(row=>row[k]||0));
    ctx.fillStyle='#99afc0';ctx.fillText(labels[k],2,top+43);ctx.fillText(scale.toFixed(1),2,top+13);
    ctx.fillStyle='#0f1c29';ctx.fillRect(72,top,w-90,82);
    for(const e of selected.trace?.events||[]){ctx.fillStyle='#f8904e55';ctx.fillRect(X(e.actualMs),top,Math.max(2,X(e.nextWriteMs)-X(e.actualMs)),82)}
    ctx.fillStyle=colors[k];
    series.forEach((r,j)=>{if(r[k]!=null)ctx.fillRect(X(j*250),top+82,Math.max(1,X(250)-72-0.5),-r[k]*82/scale)});
  }
  ctx.fillStyle='#a4b8c7';for(let t=0;t<=end;t+=Math.ceil(end/10000)*1000)ctx.fillText(t/1000+'s',X(t)-6,428);
  const pos=Math.max(0,Math.min(series.length-1,Math.floor((x-72)/(w-90)*series.length)));
  if(Number.isFinite(pos)){ctx.fillStyle='#fff';ctx.fillRect(x,10,1,405)}
  document.getElementById('info').textContent=!Number.isFinite(pos)?selected.reason:
    (pos/4).toFixed(2)+' s　'+series[pos].map((v,k)=>labels[k]+' '+(v==null?'—':v.toFixed(2))).join('　');
}
data.forEach((a,i)=>{
  const r=table.insertRow();r.onclick=()=>select(i);
  const btn=document.createElement('button');btn.textContent=a.round+' / '+a.reader+' / '+(Object.hasOwn(names,a.name)?names[a.name]:a.name);r.insertCell().append(btn);
  [a.status,a.videoMs==null?'—':(a.videoMs/1000).toFixed(2),a.frames??'—',a.drops??'—',a.maxGapMs==null?'—':Math.round(a.maxGapMs),(a.tailFreezeMs/1000).toFixed(2)].forEach(v=>r.insertCell().textContent=v);
  r.cells[1].className=a.status;
});
can.onpointermove=e=>draw(e.offsetX);can.onpointerleave=()=>draw();window.onresize=()=>draw();
select(Math.max(data.findIndex(a=>a.status==='fail'),0));
</script></html>`;
const output=html.replace('DATA_HERE',()=>JSON.stringify(data).replaceAll('<','\\u003c'));
writeFileSync(join(folder,'timeline.html'),output);

return join(folder,'timeline.html');
}
if(import.meta.main) console.log(report(process.argv[2]));
