export type ServerProtocol = 'http' | 'https';

export interface ServerAddress {
  url: string;
  protocol: ServerProtocol;
  port: number;
  explicit: boolean;
}

// Classify the parsed host, never the raw string (e.g. 192.168.1.2.example).
function isLocalHost(hostname: string) {
  const host = hostname.replace(/\.$/, '');
  if (host.startsWith('[')) {
    return host === '[::1]' || /^\[(?:f[cd][\da-f]{2}|fe[89ab][\da-f]):/.test(host);
  }
  if (!host.includes('.') || host.endsWith('.local') || host.endsWith('.lan')) return true;
  if (!/^\d+\.\d+\.\d+\.\d+$/.test(host)) return false;
  const [a, b] = host.split('.').map(Number);
  return a === 10 || a === 127 || (a === 192 && b === 168) ||
    (a === 172 && b >= 16 && b <= 31) || (a === 169 && b === 254);
}

function suggestedPort(protocol: ServerProtocol, local: boolean, standard = false) {
  if (standard) return protocol === 'https' ? 443 : 80;
  if (protocol === 'http') return 8096;
  return local ? 8920 : 443;
}

// Resolve once before login. Never probe alternate ports with credentials.
function parseAddress(input: string, override?: ServerProtocol) {
  const value = input.trim();
  if (!value || /[\\?#\s]/.test(value)) return null;
  const scheme = /^(https?):\/\//i.exec(value);
  const rest = value.slice(scheme?.[0].length ?? 0);
  const authority = rest.split('/', 1)[0];
  if (!authority || /[@%]/.test(authority) || /^https?$/i.test(authority)) return null;

  // Require brackets for IPv6 with a port. An unbracketed IPv6 literal is a host.
  const bareV6 = !authority.startsWith('[') && authority.split(':').length > 2;
  const host = bareV6 ? `[${authority}]` : authority;
  if (host.endsWith(':')) return null;
  const portText = /:(\d+)$/.exec(host)?.[1];
  const port = portText === undefined ? undefined : Number(portText);
  if (port === 0) return null;
  try {
    const url = new URL(`https://${host}${rest.slice(authority.length)}`);
    // URL otherwise turns partial IPv4 inputs such as "192.168" into a different host.
    if (/^\d+\.\d+\.\d+\.\d+$/.test(url.hostname) &&
        url.hostname !== host.split(':')[0]) return null;
    const local = isLocalHost(url.hostname);
    const protocol = (scheme?.[1].toLowerCase() as ServerProtocol | undefined) ?? override ??
      (local && port !== 443 && port !== 8920 ? 'http' : 'https');
    const resolvedPort = port ?? suggestedPort(protocol, local, !!scheme);
    url.protocol = protocol + ':';
    url.port = String(resolvedPort);
    return {
      address: { url: url.href.replace(/\/+$/, ''), protocol, port: resolvedPort, explicit: !!scheme },
      host: url.hostname + url.pathname.replace(/\/+$/, ''),
      portText,
      local,
    };
  } catch {
    return null;
  }
}

export function resolveServerAddress(input: string, override?: ServerProtocol): ServerAddress | null {
  return parseAddress(input, override)?.address ?? null;
}

export interface ConnectionDraft {
  host: string;
  port: string;
  protocol?: ServerProtocol;
  standardPort?: boolean;
}

// Keep defaults out of the editable value. A pasted URL without a port uses
// HTTP(S) semantics, even after we move its scheme into the protocol control.
export function connectionFields(draft: ConnectionDraft) {
  const parsed = parseAddress(draft.host, draft.protocol);
  const protocol = parsed?.address.protocol ?? draft.protocol ?? 'https';
  const explicit = parsed?.address.explicit;
  const standardPort = explicit ? !parsed.portText : draft.standardPort;
  const defaultPort = suggestedPort(protocol, !!parsed?.local, standardPort);
  const port = parsed?.portText ?? (explicit ? '' : draft.port.trim());
  const normalized = {
    host: parsed?.host ?? draft.host,
    port,
    protocol: explicit || parsed?.portText ? protocol : draft.protocol,
    standardPort,
  };
  const validPort = !port || (/^\d+$/.test(port) && Number(port) >= 1 && Number(port) <= 65535);
  let address: ServerAddress | null = null;
  if (parsed && validPort) {
    const url = new URL(parsed.address.url);
    url.port = port || String(defaultPort);
    address = { ...parsed.address, url: url.href.replace(/\/+$/, ''), port: Number(port || defaultPort) };
  }
  return { normalized, defaultPort, protocol, validHost: !!parsed, validPort, address };
}
