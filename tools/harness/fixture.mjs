import { createServer } from 'node:http';
import { createHash, randomUUID } from 'node:crypto';
import { execFileSync, execFile } from 'node:child_process';
import { readFileSync, mkdirSync, writeFileSync, existsSync } from 'node:fs';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { assessDiagnostic, assessHighlights } from './evaluate.mjs';
import { hdrEvidence } from './remote-evidence.mjs';

const scenario = process.argv[2] ?? 'normal';
if (!['normal','navigation','freeze','mute','late','hdr','controls'].includes(scenario)) throw Error('Unknown scenario');
const controls = scenario==='controls';
const hdr = scenario==='hdr';
const mode = scenario==='navigation'?'navigation':'normal';
const run = process.env.NOIRA_ATTEMPT_ID ?? randomUUID().replaceAll('-', '');
if(!/^[a-f0-9]{32}$/.test(run)) throw Error('Invalid attempt');
const output = fileURLToPath(new URL('../../artifacts/harness/', import.meta.url));
mkdirSync(output, { recursive: true });
const clip = join(output, (hdr?'moving-tone-v7-':'moving-tone-v5-')+scenario+'.mp4');
// Two forward taps must not hit the end before the reverse tap.
const seconds = controls ? 40 : 30;
// Gray code: adjacent frames differ in one bit, even when the compositor blends frames.
const markers = ['drawbox=128:132:384:48:black:t=fill','drawbox=128:132:32:48:white:t=fill',
  ...Array.from({length:10},(_,i)=>`drawbox=${160+32*i}:132:32:48:white:t=fill:enable='bitand(n+floor(n/2)-2*bitand(n,floor(n/2)),${1<<(9-i)})'`),
  'drawbox=128:180:384:48:white:t=fill','drawbox=128:180:32:48:black:t=fill',
  ...Array.from({length:10},(_,i)=>`drawbox=${160+32*i}:180:32:48:black:t=fill:enable='bitand(n+floor(n/2)-2*bitand(n,floor(n/2)),${1<<(9-i)})'`)];
// PQ code 192/255 is about 1,010 nits; full code white would be ~10,000,
// outside the mastering range. Preserve a black reference in the inverse row.
if (hdr) for (const [i,filter] of markers.entries()) markers[i]=filter.replace(':white:',':0xC0C0C0:');
if (scenario==='freeze') markers.push('freezeframes=first=120:last=149:replace=119');
const filter = scenario==='freeze'
  ? ['-filter_complex', '[0:v]'+markers.slice(0,-1).join(',')+',split[a][b];[a][b]'+markers.at(-1)+'[v]','-map','[v]','-map','1:a']
  : ['-vf',markers.join(',')];
const sound = ["volume=0:enable='lt(mod(t,1),0.1)'"];
if (scenario==='mute') sound.push("volume=0:enable='between(t,5,6)'");
if (scenario==='late') sound.push('adelay=220:all=1');
if (!existsSync(clip)) execFileSync('ffmpeg', ['-v','error','-nostdin','-f','lavfi','-i',
  'testsrc2=s=640x360:r=30:d='+seconds,'-f','lavfi','-i','sine=frequency=997:duration='+seconds+':sample_rate=48000',
  ...filter,'-af',sound.join(','),
  ...(hdr ? ['-c:v','libx265','-pix_fmt','yuv420p10le','-tag:v','hvc1','-color_primaries','bt2020',
    '-color_trc','smpte2084','-colorspace','bt2020nc','-x265-params',
    'log-level=error:colorprim=bt2020:transfer=smpte2084:colormatrix=bt2020nc:hdr10=1:repeat-headers=1:master-display=G(13250,34500)B(7500,3000)R(34000,16000)WP(15635,16450)L(10000000,1):max-cll=1000,400'] :
    ['-c:v','libx264']),'-preset','veryfast','-g','30','-c:a','aac','-movflags','+faststart',clip]);
const media = readFileSync(clip);
const source = { Id:'fixture-source', Name:'Motion', Container:'mp4', RunTimeTicks:seconds*10000000,
  SupportsDirectPlay:true, SupportsDirectStream:true, MediaStreams:[
    { Index:0, Type:'Video', Codec:hdr?'hevc':'h264', Width:640, Height:360, RealFrameRate:30,
      ...(hdr ? {VideoRange:'HDR10',ColorTransfer:'smpte2084',ColorSpace:'bt2020nc',ColorPrimaries:'bt2020'} : {}) },
    { Index:1, Type:'Audio', Codec:'aac', Channels:1, SampleRate:48000, IsDefault:true }] };
const item = { Id:'fixture', Type:'Movie', Name:'Noira motion fixture', MediaType:'Video',
  RunTimeTicks:source.RunTimeTicks, MediaSources:[source] };
const events = new Set();
const server = createServer((req,res) => {
  const path = new URL(req.url, 'http://localhost').pathname.toLowerCase();
  const reply = obj => {
    res.setHeader('Content-Type','application/json');
    res.end(JSON.stringify(obj));
  };
  if (path === '/videos/fixture/stream') {
    events.add('stream');
    const range = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range ?? '');
    const start = Number(range?.[1] ?? 0);
    const end = Math.min(media.length-1, Number(range?.[2] || media.length-1));
    if (start > end) { res.writeHead(416); res.end(); return; }
    if (range) res.setHeader('Content-Range', 'bytes '+start+'-'+end+'/'+media.length);
    res.writeHead(range ? 206 : 200, {'Content-Type':'video/mp4', 'Accept-Ranges':'bytes','Content-Length':end-start+1});
    res.end(media.subarray(start,end+1)); return;
  }
  if (path === '/items/fixture/playbackinfo') {
    events.add('info'); return reply({ PlaySessionId:run, MediaSources:[source] });
  }
  if (path === '/users/fixture/items/fixture') { events.add('details'); return reply(item); }
  if (path === '/users/fixture/items/latest') { events.add('catalog'); return reply([item]); }
  if (path.startsWith('/sessions/playing')) { events.add('session'); res.writeHead(204); res.end(); return; }
  reply({ Items:[], TotalRecordCount:0 });
});
await new Promise(resolve => server.listen(0,'127.0.0.1',resolve));
try {
  const activation = JSON.parse(execFileSync('pwsh.exe', ['-NoProfile','-File',
    fileURLToPath(new URL('Activate.ps1',import.meta.url)), '-Run',run,'-Port',String(server.address().port),'-Mode',controls?'controls':mode],
    {encoding:'utf8'}));
  const { trace, ...build } = activation;
  const capture = mode !== 'normal' ? null : new Promise(resolve => {
    execFile(join(output,hdr?'observer-pq.exe':'observer.exe'),[String(build.pid),...(hdr?['pq']:controls?['controls']:[])],{timeout:controls?32000:24000}, (error,stdout,stderr) =>
      resolve({error:error ? stderr.trim() || String(error.code) : null, data:stdout.trim().split(/\r?\n/)}));
  });
  let lines = [];
  const deadline = Date.now() + 45000;
  while (Date.now() < deadline) {
    await delay(250);
    if (!existsSync(trace)) continue;
    lines = readFileSync(trace,'utf8').trim().split(/\r?\n/);
    if (lines.some(l=> / (returned|[\w-]+-failed|missing-control)\b/.test(l))) break;
  }
  const observation = await capture;
  const evidence = { run, mode, scenario, ...build, events:[...events], lines, observation,
    marker:hdr?'gray10-pq-v7':'gray10-v5',clipSha256:createHash('sha256').update(media).digest('hex') };
  const verdict = assessDiagnostic(evidence);
  if (hdr) {
    verdict.highlights = assessHighlights(observation);
    verdict.hdr10 = hdrEvidence(lines) && verdict.highlights.verified;
    if (!verdict.hdr10) verdict.diagnostic = 'fail';
  }
  const expected = {freeze:'frozen-marker',mute:'audio-interruption',late:'sync-offset'}[scenario];
  const selfCheck = expected ? Boolean(verdict.failure===null && verdict.external?.issues?.includes(expected)
    && verdict.external.issues.every(issue=>issue===expected || (scenario==='freeze' && issue==='missing-frames'))
    && verdict.stages.includes('returned') && verdict.last?.[0] > 300) : undefined;
  const result = { ...evidence, ...verdict, selfCheck };
  writeFileSync(join(output,run+'.json'),JSON.stringify(result,null,2));
  console.log(JSON.stringify({ run, mode, scenario, selfCheck, version:build.version, pid:build.pid, events:result.events,
    ...verdict, failures: lines.filter(l=>l.includes('failed')), observerError:observation?.error }));
  // Never close an unrelated or previously running application.
  if (lines[0]?.endsWith(' cold-start')) execFileSync('pwsh.exe', ['-NoProfile','-File',
    fileURLToPath(new URL('StopFixture.ps1',import.meta.url)), '-ProcessId',String(build.pid),
    '-Started',build.started,'-Run',run]);
  if (expected ? !selfCheck : verdict.diagnostic !== 'pass') process.exitCode = 1;
} finally {
  server.close();
  server.closeAllConnections();
}
