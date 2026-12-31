// Accept native decimal text or JSON numbers. Never coerce missing evidence to zero.
function counter(value) {
  if(typeof value==='string' && /^\d+$/.test(value)) value=Number(value);
  return Number.isSafeInteger(value) && value>=0 ? value : null;
}

// Both arguments must come from a single snapshot. A seek resets both counters.
// Summary fields (drops, extraDrops, extra_drops) have already been adjusted.
export function nonPrerollDrops(total,preroll) {
  const all=counter(total),skipped=counter(preroll);
  return all===null || skipped===null || skipped>all ? null : all-skipped;
}

export function playbackDrops({droppedVideoFrames,seekPrerollDroppedFrames}) {
  return nonPrerollDrops(droppedVideoFrames,seekPrerollDroppedFrames);
}

// Each terminal seek row represents a distinct window, including the final burst.
export function sumSeekDrops(rows) {
  let count=0;
  for(const row of rows) {
    const drops=nonPrerollDrops(row.drops,row.skipped);
    if(drops===null || !Number.isSafeInteger(count+drops)) throw Error('Invalid seek drop counters');
    count+=drops;
  }
  return count;
}

export function continuityMeasurement(fields) {
  const gap=Number(fields.maxFrameGapMs),drops=playbackDrops(fields);
  if(!Number.isFinite(gap) || gap<=0 || drops===null) throw Error('Invalid continuity counters');
  return {gap,drops};
}
