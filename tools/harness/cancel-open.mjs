// Exercise the native graph with an unfinished response followed by a working route.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { execFile } from 'node:child_process';

const root = process.argv[2];
const helper = join(root, 'native-helper/NativePlaybackGraphHeadlessSmokeTests.exe');
const media = readFileSync(join(root, 'samples/native-headless-av-smoke.mp4'));

for (const windows of [false, true]) {
  const first = windows ? '/windows-media.mp4' : '/opening.mp4';
  const next = first + (windows ? '/next/windows-media.mp4' : '.next.mp4');
  const provider = windows ? 'windows-loopback-avio' : 'instrumented-ffmpeg-avio';
  for (const body of [false, true]) {
    let child, interrupted = 0, switched = 0;
    const server = createServer((req, res) => {
      const offset = Number(/^bytes=(\d+)-$/.exec(req.headers.range)?.[1]);
      assert.ok(Number.isSafeInteger(offset) && offset < media.length);
      res.writeHead(206, {
        'Content-Range': 'bytes ' + offset + '-' + (media.length - 1) + '/' + media.length,
        'Content-Length': media.length - offset, ETag: '"fixture"', 'Content-Type': 'video/mp4',
      });
      if (req.url === first) {
        assert.equal(++interrupted, 1);
        if (body) res.write(media.subarray(0, 16));
        // Force an actual pending read. The child otherwise waits for the network timeout.
        setTimeout(() => child.stdin.end('cancel\n'), 150);
      } else {
        assert.equal(req.url, next);
        switched++;
        res.end(media.subarray(offset));
      }
    });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    try {
      const url = 'http://127.0.0.1:' + server.address().port + first;
      const output = await new Promise((resolve, reject) => {
        child = execFile(helper, ['--stream-url', url, '--scenario', 'cancel-open'], {
          timeout: 18000, windowsHide: true, env: { ...process.env, NOIRAPLAYER_NATIVE_INSTRUMENTED_AVIO: '1' },
        }, (error, stdout) => error ? reject(error) : resolve(stdout));
      });
      assert.equal(interrupted, 1);
      assert.ok(switched > 0);
      const metrics = /cancelMs=(\d+) resumedTicks=(\d+)/.exec(output);
      assert.ok(metrics && Number(metrics[1]) < 1500 && Number(metrics[2]) >= 3_000_000);
      assert.ok(output.includes('provider=' + provider), output);
      console.log(provider, body ? 'body' : 'headers', metrics[0]);
    } finally {
      server.closeAllConnections();
      server.close();
    }
  }
}
