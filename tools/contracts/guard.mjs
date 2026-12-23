import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { resolve, relative } from 'node:path';
import { createHash } from 'node:crypto';

function stable(value) {
  if (Array.isArray(value)) return value.map(stable);
  if (value && typeof value === 'object')
    return Object.fromEntries(Object.keys(value).sort().map(k => [k, stable(value[k])]));
  return value;
}

// Reviewed separately. Generating bindings must never rewrite the v1 baseline.
export function inventory(manifest, groups) {
  const fields = {};
  for (const [group, defs] of Object.entries(groups)) {
    for (const [name, { properties, required }] of Object.entries(defs)) {
      fields[group + '/' + name] = Object.fromEntries(Object.entries(properties).map(([key, schema]) =>
        [key + (required.includes(key) ? '' : '?'), stable(schema)]));
    }
  }
  return { manifest, fields };
}

export function compatible(v1, current) {
  for (const [group, items] of Object.entries(v1.manifest)) {
    for (const [key, value] of Object.entries(items)) {
      assert.deepEqual(current.manifest[group]?.[key], value, 'v1 mapping ' + group + '.' + key);
    }
  }
  for (const [name, previous] of Object.entries(v1.fields)) {
    const fields = current.fields[name];
    assert(fields, 'Missing v1 model ' + name);
    for (const [field, shape] of Object.entries(previous))
      assert.deepEqual(fields[field], shape, 'v1 field ' + name + '.' + field);
    for (const field of Object.keys(fields))
      assert(Object.hasOwn(previous, field) || field.endsWith('?'), 'New required field ' + name + '.' + field);
  }
}

export function fingerprint(root) {
  const hash = createHash('sha256');
  for (const dir of ['contracts', 'tools/contracts']) {
    for (const path of readdirSync(resolve(root, dir), { recursive: true }).sort()) {
      if (!/\.(json|mjs)$/.test(path)) continue;
      const data = readFileSync(resolve(root, dir, path), 'utf8').replaceAll('\r\n', '\n');
      hash.update(JSON.stringify([dir, path.replaceAll('\\', '/'), data]));
    }
  }
  return hash.digest('hex');
}

function* sources(base) {
  for (const entry of readdirSync(base, { withFileTypes: true })) {
    const file = resolve(base, entry.name);
    if (entry.isDirectory()) {
      if (!/^(bin|obj|generated|Generated Files|node_modules|dist)$/i.test(entry.name)) yield* sources(file);
    } else if (/\.(cs|tsx?)$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name)) yield file;
  }
}

export function checkBoundaries(root, groups, parse) {
  const shapes = new Map();
  const names = new Set();
  for (const defs of Object.values(groups)) {
    for (const [name, def] of Object.entries(defs)) {
      names.add(name);
      const keys = Object.keys(def.properties);
      if (keys.length >= 3) shapes.set(keys.sort().join(','), name);
      // Adding an optional field must not let a duplicate of the required payload bypass the guard.
      if (def.required?.length >= 3) shapes.set([...def.required].sort().join(','), name);
    }
  }
  for (const dir of ['Core', 'App', 'Web/src']) {
    const base = resolve(root, 'src/NoiraPlayer.' + dir);
    for (const file of sources(base)) {
      const path = relative(base, file).replaceAll('\\', '/');
      const source = readFileSync(file, 'utf8');
      const fail = msg => { throw Error(path + ': ' + msg); };
      function duplicate(name, keys) {
        // These are the existing post-mapping domain objects and report, never wire inputs.
        const domain = new Set(['Emby/EmbyChapter.cs:EmbyChapter', 'Emby/EmbyPerson.cs:EmbyPerson',
          'Emby/EmbyUserData.cs:EmbyUserData', 'PlaybackQuality/PlaybackQualityReport.cs:PlaybackQualityChapter']);
        if (domain.has(path + ':' + name)) return;
        const match = shapes.get([...keys].sort().join(','));
        if (match || names.has(name)) fail('Use generated model ' + (match ?? name));
      }
      if (file.endsWith('.cs')) {
        if (path !== 'MainPage.xaml.cs' && /\bPostWebMessageAs(?:Json|String)\s*\(/.test(source)) fail('WebView send outside host');
        if (path === 'MainPage.xaml.cs') {
          for (const [, expr] of source.matchAll(/PostWebMessageAs(?:Json|String)\s*\(([^;]+)\);/g))
            if (!/^(?:Wire\.Serialize\(|WebHostInputMessageSerializer\.Serialize\(|ActivatedHomeMessage$|result\.(?:ResponseJson|PlaybackNavigationFailedResponseJson)$|_playbackNavigationPending\s*\?)/.test(expr.trim()))
              fail('Untyped host send');
        }
        for (const [, name, args] of source.matchAll(/\brecord(?:\s+(?:class|struct))?\s+(\w+)\s*\(([^)]*)\)/g)) {
          const keys = args.split(',').map(arg => arg.trim().split(/\s+/).at(-1)).filter(Boolean);
          duplicate(name, keys);
          duplicate(name, keys.map(k => k[0].toLowerCase() + k.slice(1)));
        }
        for (const [, name, body] of source.matchAll(/\b(?:class|record|struct)\s+(\w+)[^{;]*\{((?:[^{}]|\{[^{}]*\})*)\}/g)) {
          const keys = Array.from(body.matchAll(/\b(\w+)\s*\{\s*get\s*;/g), m => m[1]);
          duplicate(name, keys);
          duplicate(name, keys.map(k => k[0].toLowerCase() + k.slice(1)));
        }
        continue;
      }
      if (path !== 'bridge.ts' && /(?:\.\s*postMessage|\[\s*['"]postMessage['"]\s*\])\s*\(/.test(source))
        fail('Send through bridge.ts');
      if (!parse) continue;
      const { program, errors } = parse(path, source);
      if (errors.length) fail('Unable to inspect TypeScript');
      function visit(node) {
        if (!node || typeof node !== 'object') return;
        if (node.type === 'TSInterfaceDeclaration' || node.type === 'TSTypeAliasDeclaration') {
          // A standalone HTTP session extends the generated bootstrap with local-only credentials.
          if (!(path === 'types.ts' && node.id.name === 'SessionBootstrap' &&
            node.extends?.[0]?.expression?.name === 'HostSession')) duplicate(node.id.name, []);
        }
        if (node.type === 'TSInterfaceBody' || node.type === 'TSTypeLiteral')
          duplicate('', (node.body ?? node.members).map(m => m.key?.name ?? m.key?.value));
        if (node.type === 'CallExpression') {
          const callee = node.callee;
          const name = callee.name ?? callee.property?.name ?? callee.property?.value;
          if (name === 'postMessage' && (path !== 'bridge.ts' || node.arguments[0]?.name !== 'request'))
            fail('Untyped WebView send');
          if (name === 'requestBridge' && (node.typeArguments || node.typeParameters))
            fail('Infer the result from the registered command');
          if (name === 'getJson' && (path !== 'emby.ts' || node.typeArguments || node.typeParameters))
            fail('Use the Emby response map');
        }
        for (const value of Object.values(node)) visit(value);
      }
      visit(program);
    }
  }
}
