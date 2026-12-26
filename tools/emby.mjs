import { readFileSync } from 'node:fs';

// Read on demand. Worktrees can explicitly point to the same ignored file.
const file = new URL('../.private/emby-qa.json', import.meta.url);
const valid = value => typeof value === 'string' && value.trim() && !value.includes('\0');

export function readAccount() {
  try {
    return parseAccount(JSON.parse(readFileSync(process.env.NOIRA_QA_CONFIG || file, 'utf8').replace(/^\uFEFF/, '')));
  } catch {
    // SyntaxError and URL errors can include parts of the private input.
    throw Error('Missing or invalid .private/emby-qa.json');
  }
}

function parseAccount({ serverUrl, username, password, routes = {} }) {
  if (!valid(username) || !valid(password) || !routes || typeof routes !== 'object' || Array.isArray(routes)) throw Error();
  const lines = new Map();
  if (serverUrl !== undefined) lines.set('main', serverUrl);
  for (const [name, url] of Object.entries(routes)) {
    if (!/^[a-z0-9][a-z0-9_-]{0,39}$/.test(name) || lines.has(name)) throw Error();
    lines.set(name, url);
  }
  if (!lines.size) throw Error();
  for (const address of lines.values()) {
    if (!valid(address) || !/^https:\/\//i.test(address) || /[\s\\?#]/.test(address)) throw Error();
    const url = new URL(address);
    if (url.username || url.password) throw Error();
  }
  return { username, password, lines };
}
