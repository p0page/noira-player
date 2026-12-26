import {verifiedInputs,resumeEvidence,resumeStartup,matchingFrames} from './remote-evidence.mjs';

// Diagnostic thresholds for the 30 fps numbered fixture only, not a calibrated L2 policy.
const maxGap = rows => rows.slice(1).reduce((m, r, i) => Math.max(m, r[0] - rows[i][0]), 0);
const ms = ticks => ticks / 10000;
// scRGB green channel of the marker's white/black reference pair. Require
// sustained headroom over SDR, not an isolated highlight or an HDR desktop flag.
export function assessHighlights(observation) {
  const samples=(observation?.data??[]).filter(l=>l.startsWith('p ')).map(l=>l.split(' ').slice(1).map(Number));
  const valid=samples.filter(([t,white,black])=>Number.isFinite(t+white+black) &&
    white>9 && white<16 && black>=-0.05 && black<0.1);
  const white=valid.map(r=>r[1]).sort((a,b)=>a-b);
  return {frames:valid.length,medianScRgb:white[Math.floor(white.length/2)]??null,
    verified:!observation?.error && valid.length>=250 && ms(valid.at(-1)[0]-valid[0][0])>=9500 &&
      ms(maxGap(valid))<250};
}
export function assessOutput(observation, controls=false) {
  const missing = reason => ({ status:'unverified', reason });
  if (!observation || observation.error) return missing('observer-unavailable');
  const video = [], audio = [];
  for (const line of observation.data) {
    const [type, ...fields] = line.split(' ');
    const row = fields.map(Number);
    if (!row.every(Number.isFinite) || row[0] <= 0) return missing('invalid-data');
    if (controls && type==='t' && fields.length===2) continue;
    if (type === 'p' && fields.length===3) continue;
    if (type === 'v' && fields.length === 2) video.push([ms(row[0]),row[1]]);
    else if (type === 'a' && fields.length === 4) audio.push([ms(row[0]),...row.slice(1)]);
    else return missing('invalid-data');
  }
  const valid = video.filter(([,v])=>v>=2048 && v<4096 && !(v&1)).map(([t,v])=>{
    let n=0;
    for (let gray=(v-2048)>>1;gray;gray>>=1) n^=gray;
    return [t,n];
  }).filter(([,n])=>n<900);
  // Anchor at the first complete second: initial window composition can contain blended frames.
  const anchor = valid.find(([,n])=>n>=30 && n<=36);
  if (!anchor) return missing('marker-not-acquired');
  const start = anchor[0] - anchor[1]*1000/30;
  const window = ([t])=> t >= start+950 && t < start+11050;
  const frames = valid.filter(window), packets = audio.filter(window);
  if (!packets.length || !frames.length) return missing('incomplete-capture');
  if (packets.some((p,i)=>p[2] <= 0 || (p[3]&4) || (i>0 && p[0]<=packets[i-1][0])) ||
      frames.some((f,i)=>i>0 && f[0]<=frames[i-1][0])) return missing('bad-clock');
  if (maxGap(packets)>45 || packets.at(-1)[0]-packets[0][0]<10000 ||
      maxGap(video.filter(window))>160 || maxGap(frames)>160 || frames.at(-1)[0]-frames[0][0]<9850)
    return missing('capture-gap');
  const issues = new Set();
  if (controls) {
    // After the normal measurement window, verify a single +10 s jump
    // independently from the player's own reported position (30 fps).
    const jumps=valid.slice(1).flatMap(([t,n],i)=>
      t>start+11050 && n-valid[i][1]>100 ? [[valid[i][1],n]] : []);
    // Playback continues for 2 x 120 ms and the 500 ms quiet period,
    // so the visible step is ~276 frames even though the target is +300.
    if (jumps.length!==1 || jumps[0][0]<390 || jumps[0][0]>480 ||
        Math.abs(jumps[0][1]-jumps[0][0]-276)>12 || valid.at(-1)[1]<760)
      issues.add('seek-output');
  }
  const unique = new Set(frames.map(f=>f[1])).size;
  let lastChange = frames[0][0], longest = 0;
  for (let i=1;i<frames.length;i++) {
    const [t,n] = frames[i];
    if (n !== frames[i-1][1]) {
      longest = Math.max(longest,t-lastChange);
      lastChange = t;
    }
    if (n < frames[i-1][1]) issues.add('marker-order');
  }
  longest = Math.max(longest,frames.at(-1)[0]-lastChange);
  if (longest>160) issues.add('frozen-marker');
  if (unique < 290) issues.add('missing-frames');
  const tone = packets.filter(p=>p[1]>150);
  if (tone.length<800 || maxGap(tone)>180) issues.add('audio-interruption');
  const offsets = [];
  for (let s=1;s<=10;s++) {
    const candidates = frames.filter(f=>f[1]===s*30);
    const boundary = candidates[0];
    if (candidates.length>1 && candidates.at(-1)[0]-boundary[0]>100) {
      issues.add('ambiguous-marker');
      continue;
    }
    if (!boundary) continue;
    const onset = packets.find((p,i)=>i>0 && p[1]>150 && packets[i-1][1]<=150 &&
      Math.abs(p[0]-boundary[0]-100)<450);
    if (onset) offsets.push(Math.round(onset[0]-boundary[0]-100));
  }
  if (offsets.some(v=>Math.abs(v)>120)) issues.add('sync-offset');
  return { status:issues.size?'fail':offsets.length<8?'unverified':'pass',
    issues:[...issues], distinctFrames:unique, longestFrameMs:Math.round(longest),
    tonePackets:tone.length, offsetsMs:offsets };
}

export function checkReports(reports, lines) {
  const stop=reports.findIndex(r=>r.kind==='stopped');
  const expected=Number(lines.find(l=>l.includes(' replay '))?.split(' ')[2]);
  return reports[0]?.kind==='start' && reports[0].ticks>=0 && reports[0].ticks<1e7 && stop>0 &&
    reports.filter(r=>r.kind==='start').length===2 && reports.filter(r=>r.kind==='stopped').length===2 &&
    reports.slice(1,stop).every(r=>r.kind==='progress') &&
    reports.slice(1,stop).some(r=>r.paused===true) &&
    reports.slice(1,stop).some(r=>!r.paused && r.ticks>=20e7) &&
    expected>20e7 && reports[stop].ticks===expected &&
    reports[stop+1]?.kind==='start' && Math.abs(reports[stop+1].ticks-expected)<2e7 &&
    reports.at(-1).kind==='stopped' && reports.at(-1).ticks>expected+2e7 &&
    lines.some(l=>l.endsWith(' stop-report accepted')) &&
    ['GamepadDPadLeft','GamepadLeftShoulder'].every(k=>lines.some(l=>l.endsWith(' preview-canceled '+k)));
}

export function verifiedSourceSwitch(lines, events, reports, observation) {
  const before = Number(lines.find(l=>l.includes(' source-picker '))?.split(' ')[2]);
  const rows = lines.filter(l=>l.includes(' source-clock ')).map(l=>l.split(' '));
  const samples = rows.map(r=>r.slice(2).map(Number));
  const stop = reports.findIndex(r=>r.kind==='stopped');
  const switched = reports.findIndex(r=>r.kind==='progress' && r.source==='fixture-alt');
  const cleared=lines.findIndex(l=>l.endsWith(' source-unobscured'));
  return before>0 && cleared>lines.findIndex(l=>l.includes(' source-picker ')) &&
    cleared<lines.findIndex(l=>l.includes(' source-clock ')) && events.includes('stream-alt') && samples.length===3 &&
    samples.every(([width,video,audio,frames],i)=>width===320 && frames>0 &&
      [video,audio,frames].every(Number.isSafeInteger) &&
      (i ? video>samples[i-1][1] && audio>samples[i-1][2] && frames>samples[i-1][3]
         : Math.abs(video-before)<2e7 && Math.abs(audio-before)<2e7)) &&
    matchingFrames(observation, +rows[0][0], +rows.at(-1)[0], samples[0][1])>=18 &&
    reports[0]?.source==='fixture-source' && switched>0 && stop>switched &&
    reports.slice(switched,stop+1).every(r=>r.source==='fixture-alt') &&
    Math.abs(reports[switched].ticks-before)<2e7 && reports[stop].ticks>before;
}

export function verifiedOpening(lines, events, reports) {
  const menu = lines.findIndex(l=>l.endsWith(' page-input opening GamepadA'));
  const edit = lines.findIndex(l=>l.endsWith(' opening-edited'));
  return menu>=0 && edit>menu && edit<lines.findIndex(l=>l.includes(' metrics ')) &&
    reports[0]?.source==='fixture-source' && !events.includes('duplicate-info') &&
    !events.includes('unexpected-subtitle');
}

export function assessDiagnostic({mode, lines, events, reports=[], observation, scenario}) {
  const stages = lines.map(l=>l.split(' ')[1]);
  const metrics = lines.filter(l=>l.includes(' metrics ')).map(l=>l.split(' ').slice(2).map(Number));
  const route = ['cold-start','web-ready','card-click','play-click','bridge'].every(s=>stages.includes(s))
    && ['catalog','details'].every(s=>events.includes(s));
  const injected = mode==='navigation';
  const controls = scenario==='controls';
  const external = injected ? null : assessOutput(observation,controls);
  const failure = stages.find(s=>s?.endsWith('-failed') || s==='missing-control');
  const injectionDetected = lines.some(l=>l.endsWith('navigation-failed InvalidOperationException 80131509'))
    && !stages.includes('navigated') && !events.includes('stream') && !metrics.length;
  // Seeking resets native counters; assess the uninterrupted window separately.
  const steady = controls ? metrics.slice(0,24) : metrics;
  const progress = steady.length>=20 && steady.at(-1)[0]-steady[0][0]>250 &&
    steady.at(-1)[1]>steady[0][1] && steady.at(-1)[2]-steady[0][2]>90000000;
  const ticks = name=>Number(lines.find(l=>l.split(' ')[1]===name)?.split(' ')[2]);
  const landing = lines.find(l=>l.includes(' landing '))?.match(/ first=(\d+) /);
  const resume = controls ? events.includes('readback') && !events.includes('invalid-report') &&
    checkReports(reports,lines) && resumeEvidence(lines,observation,true) : undefined;
  const switched = controls ? verifiedSourceSwitch(lines,events,reports,observation) : undefined;
  const opening = controls ? verifiedOpening(lines, events, reports) : undefined;
  const interaction = !controls || (opening && resume && switched &&
    verifiedInputs(lines.filter(l=>!l.endsWith(' page-input opening GamepadA'))) && Math.abs(ticks('resume')-ticks('paused'))<=1000000 &&
    Math.abs(Number(landing?.[1])-ticks('seek')-100000000)<=1000000);
  const ok = route && (injected ? injectionDetected :
    mode==='normal' && !failure && stages.includes('navigated') && stages.includes('returned') &&
    events.includes('info') && events.includes('stream') && events.includes('session') &&
    progress && interaction && external.status==='pass');
  const startup=controls ? resumeStartup(lines) : undefined;
  return { diagnostic:ok?'pass':'fail', external, opening, resume, switched, resumeToSampleMs:startup?.ms,
    failure:failure ?? null,
    acceptance:'unverified', reason:'Loopback fixture is not Emby Server', stages:[...new Set(stages)],
    first:metrics[0], last:metrics.at(-1) };
}
