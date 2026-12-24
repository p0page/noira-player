// Process private LocalState logs offline. Never write media, URLs or device identifiers.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const [mode, path, revision] = process.argv.slice(2)
assert(path && ['rgb', 'playback'].includes(mode), 'Use rgb <dv5-rgb.log> or playback <dv5.log> <revision>')
const lines = readFileSync(path, 'utf8').trim().split(/\r?\n/)
if (mode === 'rgb') {
  assert.equal(lines.length, 36, 'Incomplete comparison')
  const timestamps = new Set()
  for (const line of lines) {
    const pair = /^pts=(\d+) pixels=28800 diff=0 max=0 mae=0\.000 /.exec(line)
    assert(pair, 'Unexpected sample count or RGB mismatch')
    timestamps.add(pair[1])
  }
  assert.equal(timestamps.size, 36)
  console.log('Matched 36 RGB10 grids, 1,036,800 samples.')
} else {
  assert(revision && lines[0] === 'revision=' + revision + ' compare=False', 'Wrong revision or comparison mode')
  const target = Number(/loopTarget=(\d+)/.exec(lines[1])?.[1])
  assert(Number.isFinite(target))
  const passes = new Map()
  let lastElapsed = 0
  for (const line of lines.slice(2)) {
    assert(!/NativePlaybackState_Failed|DV5 Lab\s+\|/.test(line), 'Playback failed')
    if (!line.includes('pass=')) continue
    assert(line.includes('DV5 v' + revision + ' ') && line.includes('HDR active True') &&
      line.includes('R10G10B10A2_UNORM') && line.includes('RGB_FULL_G2084_NONE_P2020') &&
      line.includes('DV=5 ') && line.includes('sw=0 ') && line.includes('independent-d3d11 validated') &&
      line.includes('kind=DolbyVisionProfile5 '), 'Missing HDR10 or hardware DV5 evidence')
    const read = pattern => {
      const value = Number(pattern.exec(line)?.[1])
      assert(Number.isFinite(value), 'Missing counter ' + pattern)
      return value
    }
    const pass = read(/pass=(\d+)/)
    const snapshot = {
      seconds: read(/Y RGB ([\d.]+) s/), shown: read(/shown (\d+)/), dropped: read(/dropped (\d+)/),
      audio: read(/ A=(\d+)/), video: read(/ V=(\d+)/), gapMs: read(/gap=([\d.]+)/),
      medianMs: read(/interval=([\d.]+)/), p95Ms: read(/interval=[\d.]+\/([\d.]+)/)
    }
    assert.equal(pass, passes.has(pass) ? passes.size : passes.size + 1)
    const prev = passes.get(pass)
    const elapsed = read(/^([\d.]+) /)
    assert(elapsed > lastElapsed, 'Non-increasing wall clock')
    // The sampler runs every two seconds. A delayed or missing tick must be visible.
    if (prev) assert(elapsed - lastElapsed < 4, 'Missing playback telemetry in pass ' + pass)
    lastElapsed = elapsed
    assert.equal(snapshot.dropped, 0, 'Dropped frames in pass ' + pass)
    assert(snapshot.shown > (prev?.shown ?? 0) && snapshot.audio > (prev?.audio ?? 0) &&
      snapshot.video > (prev?.video ?? 0), 'Video or audio stalled in pass ' + pass)
    if (pass > 1) {
      assert.equal(read(/first=(-?\d+)/), target, 'Incorrect seek landing')
      assert.equal(read(/seekTarget=(-?\d+)/), target, 'Incorrect demux target')
    }
    passes.set(pass, snapshot)
  }
  // Count completed intervals only when a subsequent pass confirms a seek.
  console.table(Object.fromEntries(passes))
  assert(passes.size >= 4, 'Need three completed loops and a fourth pass')
  for (const [pass, s] of passes) {
    if (pass === passes.size) continue
    assert(s.seconds >= 28 && s.shown / s.seconds >= 23, 'Incomplete or slow playback in pass ' + pass)
  }
  console.log('Verified HDR10 playback and', passes.size - 1, 'seek landings.')
}
