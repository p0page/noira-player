// Deterministic selection; never let the model decide whether a missing case counts.
export function select(paths) {
  const files = paths.map(p=>p.replaceAll('\\','/').toLowerCase());
  const major = files.some(p=>p.startsWith('src/') && /noiraplayer\.native\/|decoder|renderer|playbackgraph|synchroniz|audioclock|playbackbackend/.test(p));
  const unknown = !files.length || files.some(p=>! /^(docs\/|tests\/|tools\/harness\/|src\/noiraplayer\.(web|app|native|core)\/)/.test(p)
    || /\.(props|targets|csproj|vcxproj)$/.test(p)
    || (/^src\/noiraplayer\.(core|app)\//.test(p) && !/playback|subtitle|audio|video|native|emby|mainpage|bridge/.test(p)));
  const playback = major || unknown || files.some(p=>/playback|subtitle|audio|video|native|emby|mainpage|bridge|detailspage|app\.tsx|harness/.test(p));
  const cases = new Set(['auth-layout','detail-play-return']);
  if (playback) {
    cases.add('marked-av');
    cases.add('remote-base');
    for (const [name,pattern] of [['seek',/seek|timeline/],['subtitle',/subtitle|overlay/],
      ['audio-switch',/audio|stream/],['pause',/pause|transport/]]) {
      if (unknown || major || files.some(p=>pattern.test(p))) cases.add(name);
    }
  }
  if (major) for (const c of ['long-play','network-recovery','hdr','codec-matrix']) cases.add(c);
  return { level:major?'L3':playback?'L2':'L1', cases:[...cases], uncertain:unknown };
}

export function gate(plan, reports, build, run) {
  const byCase = new Map();
  for (const report of reports) {
    if (report.build!==build || report.run!==run || !build || !run || byCase.has(report.case))
      return {status:'unverified',reason:'invalid-report-identity'};
    byCase.set(report.case,report);
  }
  const missing = [], failed = [], exceptions = [];
  for (const name of plan.cases) {
    const r = byCase.get(name);
    if (r?.status==='fail') failed.push(name);
    else if (name==='remote-base' && r?.status==='unavailable' && r.attempted && r.independentOutage && !r.clientError)
      exceptions.push(name);
    else if (r?.status!=='pass' || !r.evidence || r.injected ||
      (name!=='auth-layout' && (!r.actualPackage || !r.detailPath || !r.internal || !r.external ||
       r.environment!==(name==='remote-base'?'remote-emby':'local-emby')))) missing.push(name);
  }
  return {status:failed.length?'fail':missing.length?'unverified':exceptions.length?'local-only':'pass',
    missing, failed, exceptions, uncertain:plan.uncertain};
}
