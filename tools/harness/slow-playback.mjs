// Keep audio and video advancing together while the link supplies only
// 70% of the media bitrate. The audio queue cannot stay primed here.
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { promisify } from 'node:util';

const root = process.argv[2];
const helper = join(root, 'native-helper/NativePlaybackGraphHeadlessSmokeTests.exe');
// The preceding burst case generated this local 8 s, 40 Mbit/s sample.
const bytes = readFileSync(join(root, 'samples/burst.mp4'));
assert.ok(bytes.length >= 38_000_000 && bytes.length <= 42_000_000);
const bytesPerMs = 40_000_000 * 0.7 / 8000;
const offsets = [];
const server = createServer(async (req, res) => {
  const offset = Number(/^bytes=(\d+)-$/.exec(req.headers.range)?.[1]);
  offsets.push(offset);
  res.writeHead(206, {
    'Content-Range': 'bytes ' + offset + '-' + (bytes.length - 1) + '/' + bytes.length,
    'Content-Length': bytes.length - offset, ETag: '"sample"', 'Content-Type': 'video/mp4',
  });
  const start = performance.now();
  for (let i = offset; i < bytes.length && !res.destroyed; i += 65536) {
    const delay = start + (i - offset) / bytesPerMs - performance.now();
    if (delay > 0) await wait(delay);
    if (res.destroyed) return;
    if (!res.write(bytes.subarray(i, i + 65536))) await new Promise(resolve => {
      function ready() {
        res.off('drain', ready);
        res.off('close', ready);
        resolve();
      }
      res.once('drain', ready);
      res.once('close', ready);
    });
  }
  res.end();
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
try {
  const url = 'http://127.0.0.1:' + server.address().port + '/windows-media.mp4';
  const { stdout } = await promisify(execFile)(helper, [
    '--stream-url', url, '--scenario', 'end-of-stream', '--duration-seconds', '22',
  ], { timeout: 30000, env: { ...process.env, NOIRAPLAYER_NATIVE_INSTRUMENTED_AVIO: '1' } });
  const fields = Object.fromEntries(stdout.trim().split(/\s+/).map(t => t.split('=')));
  const { renderedVideoFrames, submittedAudioFrames, droppedVideoFrames, maxFrameGapMs } = fields;
  console.log({ offsets, renderedVideoFrames, submittedAudioFrames, droppedVideoFrames, maxFrameGapMs });
  assert.deepEqual(offsets, [0]);
  assert.equal(fields.endOfStreamObserved, '1');
  assert.equal(fields.playbackFailed, '0');
  assert.ok(+renderedVideoFrames >= 210 && +submittedAudioFrames > 350);
  assert.ok(Number.isFinite(+maxFrameGapMs) && +maxFrameGapMs>0 && Number.isInteger(+droppedVideoFrames) && +droppedVideoFrames>=0);
  console.log('measure '+JSON.stringify({gap:+maxFrameGapMs,drops:+droppedVideoFrames}));
} finally {
  server.closeAllConnections();
  server.close();
}
