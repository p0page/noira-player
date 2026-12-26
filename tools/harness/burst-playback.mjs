// A paced 40 Mbit/s source loses its connection throughput for 3.8 s.
// Stop accepting more data after 950 ms or 30 MiB, whichever comes first.
// Respect backpressure so the server cannot hide the pause in its own buffer.
import assert from 'node:assert/strict';
import { execFileSync, execFile } from 'node:child_process';
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { promisify } from 'node:util';

const root = process.argv[2];
const helper = join(root, 'native-helper/NativePlaybackGraphHeadlessSmokeTests.exe');
const file = join(root, 'samples/burst.mp4');
execFileSync('ffmpeg', [
  '-loglevel', 'error', '-y', '-stream_loop', '1', '-i', join(root, 'samples/native-headless-av-smoke.mp4'),
  '-map', '0:v:0', '-map', '0:a:0', '-c:v', 'libx264', '-preset', 'ultrafast', '-b:v', '40M',
  '-minrate', '40M', '-maxrate', '40M', '-bufsize', '4M', '-x264-params', 'nal-hrd=cbr',
  '-c:a', 'copy', '-t', '8', '-movflags', '+faststart', file,
]);
const bytes = readFileSync(file);
const offsets = [];
let pausedAt;
const server = createServer(async (req, res) => {
  const offset = Number(/^bytes=(\d+)-$/.exec(req.headers.range)?.[1]);
  offsets.push(offset);
  res.writeHead(206, {
    'Content-Range': 'bytes ' + offset + '-' + (bytes.length - 1) + '/' + bytes.length,
    'Content-Length': bytes.length - offset, ETag: '"sample"', 'Content-Type': 'video/mp4',
  });
  const start = performance.now();
  for (let i = offset; i < bytes.length && !res.destroyed; i += 65536) {
    if (!offset && pausedAt == null && (performance.now() - start >= 950 || i >= 30 * 1024 * 1024)) {
      pausedAt = i;
      await wait(3800);
    }
    if (res.destroyed) return;
    if (!res.write(bytes.subarray(i, i + 65536))) await new Promise(resolve => res.once('drain', resolve));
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
  console.log({ pausedAt, offsets, renderedVideoFrames, submittedAudioFrames, droppedVideoFrames, maxFrameGapMs });
  assert.ok(pausedAt > 0 && pausedAt < bytes.length);
  assert.deepEqual(offsets, [0]);
  assert.equal(fields.endOfStreamObserved, '1');
  assert.equal(fields.playbackFailed, '0');
  assert.ok(+renderedVideoFrames >= 236 && +submittedAudioFrames > 350);
  assert.ok(Number.isFinite(+maxFrameGapMs) && +maxFrameGapMs>0 && Number.isInteger(+droppedVideoFrames) && +droppedVideoFrames>=0);
  console.log('measure '+JSON.stringify({gap:+maxFrameGapMs,drops:+droppedVideoFrames}));
} finally {
  server.closeAllConnections();
  server.close();
}
