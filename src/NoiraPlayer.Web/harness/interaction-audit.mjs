import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseSync } from 'vite';

const web = 'src/NoiraPlayer.Web/';
const pathsFile = web + 'harness/focus-regression.mjs';
const regionsFile = web + 'src/focus/regions.json';

// Inspect literal action/expectation pairs without executing code from a Git revision.
// Keep multiplicity: a second Left at the first card is a separate boundary check.
function journeys(source) {
  const { program, errors } = parseSync('focus-regression.mjs', source);
  if (errors.length) throw Error('Cannot inspect focus journeys');
  const paths = program.body.flatMap(node => node.declarations ?? [])
    .find(node => node.id.name === 'paths')?.init.properties ?? [];
  return new Map(paths.map(({ key, value }) => [key.name ?? key.value,
    value.elements.filter(step => step?.type === 'ArrayExpression' && step.elements.length >= 2)
      .map(step => [step.elements[0].value, JSON.stringify(step.elements, (key, value) =>
        ['start','end','raw'].includes(key) ? undefined : value)])
  ]));
}

function newAssertions(before, after) {
  const previous = journeys(before);
  const additions = new Map();
  for (const [name, steps] of journeys(after)) {
    const old = (previous.get(name) ?? []).map(([, text]) => text);
    for (const [action, text] of steps) {
      const index = old.indexOf(text);
      if (index >= 0) old.splice(index, 1);
      else if (action && action !== 'start') {
        if (!additions.has(name)) additions.set(name, new Set());
        additions.get(name).add(action);
      }
    }
  }
  return additions;
}

export function checkInteractionChanges(changes) {
  const issues = [];
  const path = changes.get(pathsFile);
  const assertions = path ? newAssertions(path.before, path.after) : new Map();
  const declarations = changes.get(regionsFile);
  if (declarations) {
    const old = JSON.parse(declarations.before || '[]');
    for (const region of JSON.parse(declarations.after)) {
      const prev = old.find(r => r.id === region.id);
      const actions = assertions.get(region.journey);
      if ((!prev || prev.type !== region.type || prev.owner !== region.owner ||
           prev.journey !== region.journey || prev.keys !== region.keys) && !actions)
        issues.push('missing-journey-update:' + region.id + ':' + region.journey);
      for (const edge of ['Left','Right','Up','Down']) {
        const id = edge.toLowerCase();
        if (JSON.stringify(prev?.exits?.[id]) === JSON.stringify(region.exits?.[id])) continue;
        if (!actions?.has('Arrow' + edge) && !actions?.has('move' + edge))
          issues.push('missing-edge-case:' + region.id + ':' + region.journey + ':' + edge);
      }
    }
  }

  const files = [...changes.keys()];
  const adds = (file, pattern) => changes.get(file).added.some(line => pattern.test(line.trim()));
  const webRule = files.some(file => file.startsWith(web + 'src/') && !file.includes('.test.') && (
    /\/(focus|navigation)\/.*\.tsx?$|\/components\/(Guide|BrowseShell|BrowseTabHost)\.tsx$/.test(file) ||
    (file.endsWith('.tsx') && changes.get(file).lines.some(line =>
      /FocusScope|boundaryDirections|orderedKeys|onNavigate|onSwitchTab|focusKey=|<Focusable\b/.test(line))) ||
    (file.endsWith('.css') && changes.get(file).layout)
  ));
  const unit = files.some(file => file.startsWith(web + 'src/') &&
    /\/(focus\/|navigation\/|pages\/|components\/|App\.)[^/]*\.?test\.tsx?$/.test(file) &&
    adds(file, /^expect\(|^await waitFor\(\(\) => expect\(/));
  const probe = files.some(file => file.startsWith(web + 'harness/') &&
    /\/(xbox-input|details-layout|auth-layout|focus-regression|tab-performance)\.mjs$/.test(file) &&
    adds(file, /^(?:assert[.(]|.*\b(?:issues|errors)\.push\()/));
  if ((webRule || declarations) && !unit) issues.push('missing-web-interaction-assertion');
  if ((webRule || declarations) && !assertions.size && !probe) issues.push('missing-browser-interaction-assertion');

  const native = files.some(file =>
    /NoiraPlayer\.(App|Core)\/(Input\/|Web\/WebInput|Playback\/(Playback(Transport|Overlay|MoreDrawer|SeekGesture)|ManualDirectStreamInput))/.test(file) ||
    (/NoiraPlayer\.App\/(Views\/PlaybackPage|MainPage|App)\.xaml(\.cs)?$/.test(file) &&
      changes.get(file).lines.some(line => /Focus|KeyDown|KeyUp|Input|Gamepad|TabStop|Click=|Accelerator/.test(line))));
  if (native && !files.some(file => /^tests\/NoiraPlayer\.Core\.Tests\/.*(Gamepad|Input|PlaybackTransport|PlaybackOverlay|PlaybackMoreDrawer|PlaybackSeekGesture).*Tests\.cs$/.test(file) &&
      adds(file, /^Assert\./))) issues.push('missing-native-interaction-assertion');
  return { status: issues.length ? 'fail' : 'pass', issues, journeys: [...assertions.keys()] };
}

// Compare the working tree (including staged and new files) or the last commit
// on a clean checkout. An explicit base covers a multi-commit integration.
export function interactionAudit(root, git, dirty) {
  const ref = process.env.NOIRA_INTERACTION_BASE || (dirty.length ? 'HEAD' : 'HEAD^');
  const base = git('rev-parse','--verify','--end-of-options',ref + '^{commit}');
  const files = new Set([...git('diff','--no-renames','--name-only','-z',base,'--','src','tests').split('\0'), ...dirty]);
  const untracked = new Set(git('ls-files','-z','--others','--exclude-standard','--','src','tests').split('\0'));
  const changes = new Map();
  for (const file of files) {
    if (!/^(src|tests)\/.*\.(?:tsx?|mjs|css|cs|xaml)$/.test(file) && file !== regionsFile) continue;
    const target = join(root,file);
    const patch = !untracked.has(file)
      ? git('diff','--no-color','--no-renames','-U0',base,'--',file).split('\n').filter(line=>/^[+-](?![+-])/.test(line))
      : readFileSync(target,'utf8').split('\n').map(line=>'+'+line);
    const lines = patch.map(line=>line.slice(1));
    const added = patch.filter(line=>line.startsWith('+')).map(line=>line.slice(1));
    const change = {lines, added};
    if (file === pathsFile || file === regionsFile || file.endsWith('.css')) {
      change.before = git('ls-tree','--name-only',base,'--',file) ? git('show',base+':'+file) : '';
      change.after = existsSync(target) ? readFileSync(target,'utf8') : '';
      if (file.endsWith('.css')) {
        const geometry = css => [...css.matchAll(/([^{}]*(?:\.guide\b|\.library-page__grid\b|\.media-row__track\b)[^{}]*)\{([^{}]*)\}/g)]
          .flatMap(([,selector,body])=>body.split(';').filter(prop=>/^\s*(display|grid-template-columns|flex-direction|position|inset|top|left|order)\s*:/.test(prop))
            .map(prop=>(selector+prop).replace(/\s/g,'')));
        change.layout = JSON.stringify(geometry(change.before)) !== JSON.stringify(geometry(change.after));
      }
    }
    changes.set(file,change);
  }
  return {base, ...checkInteractionChanges(changes)};
}
