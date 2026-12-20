// Two synthetic PGS display sets at different X coordinates, each followed by a clear.
const fs = require('node:fs');
const u16 = n => [(n >> 8) & 255, n & 255];
const u32 = n => [...u16(n >> 16), ...u16(n)];
const bytes = [];

function segment(seconds, type, payload) {
  const clock = u32(seconds * 90000);
  bytes.push(0x50, 0x47, ...clock, ...clock, type, ...u16(payload.length), ...payload);
}

function display(seconds, x) {
  const canvas = [...u16(320), ...u16(180)];
  const composition = [...canvas, 0x10, ...u16(seconds), x ? 0x80 : 0, 0, 0, x ? 1 : 0];
  if (x) composition.push(0, 0, 0, 0, ...u16(x), 0, 140);
  segment(seconds, 0x16, composition);
  if (x) {
    segment(seconds, 0x17, [1, 0, 0, 0, 0, 0, ...canvas]);
    segment(seconds, 0x14, [0, 0, 0, 16, 128, 128, 0, 1, 235, 128, 128, 255]);
    // Eight rows of 16 opaque white pixels, run-length encoded.
    const rle = Array.from({ length: 8 }, () => [0, 0x90, 1, 0, 0]).flat();
    segment(seconds, 0x15, [0, 0, 0, 0xc0, 0, ...u16(rle.length + 4), 0, 16, 0, 8, ...rle]);
  }
  segment(seconds, 0x80, []);
}

display(1, 20);
display(2);
display(3, 80);
display(4);
fs.writeFileSync('two.sup', Buffer.from(bytes));
fs.writeFileSync('two.srt', '1\n00:00:01,000 --> 00:00:02,000\nFirst\n\n2\n00:00:03,000 --> 00:00:04,000\nSecond\n\n');
fs.writeFileSync('overlap.srt', '1\n00:00:01,000 --> 00:00:05,000\nSign\n\n2\n00:00:02,000 --> 00:00:04,000\nDialogue\n\n');
