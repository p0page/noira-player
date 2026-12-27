// Stable UI Automation selectors. Never use labels (which may contain account
// details), titles, addresses or literal catalog identifiers as control IDs.
// The suffix added by the component keeps duplicate/inert panels distinct.
export function controlId(key: string, source?: string) {
  if (key.startsWith('search-card:')) return 'result-' + ordinal(key);
  if (key.startsWith('choice:') && source) return 'version-' + ordinal(source);
  return /^(?:auth|route|guide|details-action|choice|server|settings):[a-z-]+$/.test(key) || key === 'search-input'
    ? key : undefined;
}

// A display key only. Duplicate matches must never select a row implicitly.
function ordinal(key: string) {
  let n = 0;
  for (let i = 0; i < key.length; i++) n = (Math.imul(n, 31) + key.charCodeAt(i)) >>> 0;
  return n.toString(36);
}
