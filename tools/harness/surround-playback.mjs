// Run on the isolated native harness sample, using real multi-channel AAC tracks.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const root = process.argv[2];
const helper = join(root, 'native-helper/NativePlaybackGraphHeadlessSmokeTests.exe');
const file = join(root, 'samples/surround-switch.mp4');
const signal = layout => {
  const waves = Array.from({ length: layout === '7.1' ? 8 : 6 }, (_, i) =>
    '0.004*sin(2*PI*' + (i === 3 ? 75 : 260 + 60*i) + '*t)');
  return 'aevalsrc=' + waves.join('|') + ':s=48000:d=6:c=' + layout;
};
execFileSync('ffmpeg', ['-y','-loglevel','error','-i',join(root,'samples/native-headless-av-smoke.mp4'),
  '-f','lavfi','-i',signal('5.1'),'-f','lavfi','-i',signal('7.1'),
  '-map','0:v:0','-map','1:a','-map','2:a','-c:v','copy','-c:a','aac','-b:a','512k','-movflags','+faststart',file]);
const streams = JSON.parse(execFileSync('ffprobe', ['-v','error','-select_streams','a',
  '-show_entries','stream=channels,channel_layout','-of','json',file])).streams;
assert.deepEqual(streams.map(s=>s.channels), [6,8]);
for (const cache of [true, false]) {
  const out = execFileSync(helper, ['--stream-url',pathToFileURL(file).href,
    '--scenario','paused-audio-switch', ...(cache ? [] : ['--disable-switch-packet-cache'])],
    {encoding:'utf8',timeout:20000,stdio:['ignore','pipe','pipe']});
  console.log('paused-audio-switch', out.trim());
  assert.equal(out.trim(), `stayedPaused=1 changed=1 resumed=1 cacheHit=${Number(cache)}`);
}
for (const scenario of ['audio-switch','timeline','pause-resume','end-of-stream']) {
  const options = scenario === 'timeline' ? ['--seek-target-position-ticks','30000000'] :
    scenario === 'pause-resume' ? ['--pause-seconds','1'] : [];
  const out = execFileSync(helper,['--stream-url',pathToFileURL(file).href,'--duration-seconds',
    scenario === 'end-of-stream' ? '10' : '4','--scenario',scenario,...options],
    {encoding:'utf8',timeout:20000,stdio:['ignore','pipe','pipe']});
  const fields = Object.fromEntries(out.trim().split(/\s+/).map(pair=>pair.split('=')));
  const { renderedVideoFrames, submittedAudioFrames, playbackFailed, audioSwitchStatus,
    seekStatus, pauseResumeStatus, endOfStreamObserved } = fields;
  console.log({scenario,renderedVideoFrames,submittedAudioFrames,playbackFailed,audioSwitchStatus,
    seekStatus,pauseResumeStatus,endOfStreamObserved});
  assert.equal(playbackFailed, '0');
  assert.ok(+renderedVideoFrames > 5 && +submittedAudioFrames > 5);
  if (scenario === 'audio-switch') assert.equal(audioSwitchStatus,'completed');
  if (scenario === 'timeline') assert.equal(seekStatus,'completed');
  if (scenario === 'pause-resume') assert.equal(pauseResumeStatus,'completed');
  if (scenario === 'end-of-stream') assert.equal(endOfStreamObserved,'1');
}
