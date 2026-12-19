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

// Resolve once before login. Never probe alternate ports with credentials.
export function resolveServerAddress(input: string, override?: ServerProtocol): ServerAddress | null {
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
    const standard = protocol === 'https' ? 443 : 80;
    const resolvedPort = port ?? (scheme ? standard : protocol === 'http' ? 8096 : local ? 8920 : 443);
    url.protocol = protocol + ':';
    url.port = String(resolvedPort);
    return { url: url.href.replace(/\/+$/, ''), protocol, port: resolvedPort, explicit: !!scheme };
  } catch {
    return null;
  }
}
