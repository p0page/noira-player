import { describe, expect, it } from 'vitest';
import { connectionFields, resolveServerAddress } from './serverAddress';

describe('optional port', () => {
  it.each([
    ['example.org', 443, 'https://example.org'],
    ['nas', 8920, 'https://nas:8920'],
    ['http://nas/path', 80, 'http://nas/path'],
    ['https://nas/path', 443, 'https://nas/path'],
    ['https://[::1]:9443/emby', 8920, 'https://[::1]:9443/emby'],
    ['nas:8920', 8920, 'https://nas:8920'],
  ] as const)('keeps the displayed default and submitted URL in sync for %s', (host, port, url) => {
    const initial = connectionFields({ host, port: '' });
    const committed = connectionFields(initial.normalized);
    expect(committed.address?.url).toBe(url);
    const cleared = connectionFields({ ...committed.normalized, port: '' });
    expect(cleared.normalized.port).toBe('');
    expect(cleared.defaultPort).toBe(port);
    expect(cleared.address?.port).toBe(port);
  });
});

describe('server address entry', () => {
  it.each([
    [' 192.168.1.10 ', 'https://192.168.1.10:8920'],
    ['10.0.0.3:9070', 'https://10.0.0.3:9070'],
    ['172.31.0.2', 'https://172.31.0.2:8920'],
    ['172.32.0.2', 'https://172.32.0.2'],
    ['NAS', 'https://nas:8920'],
    ['media.local/library/', 'https://media.local:8920/library'],
    ['nas:443', 'https://nas'],
    ['media.lan:8920/emby', 'https://media.lan:8920/emby'],
    ['fd00::5', 'https://[fd00::5]:8920'],
    ['[::1]:8097', 'https://[::1]:8097'],
    ['[2001:db8::2]', 'https://[2001:db8::2]'],
    ['emby.example.org', 'https://emby.example.org'],
    ['media.example.org:8443/MyEmby/', 'https://media.example.org:8443/MyEmby'],
    ['192.168.1.2.example', 'https://192.168.1.2.example'],
    ['https://nas/', 'https://nas'],
    ['http://nas/emby/', 'http://nas/emby'],
    ['HTTPS://media.local:9443/MyPath', 'https://media.local:9443/MyPath'],
  ])('resolves %s to %s', (input, expected) => {
    expect(resolveServerAddress(input)?.url).toBe(expected);
  });

  it('changes only implicit defaults when switching protocols', () => {
    expect(resolveServerAddress('nas', 'https')?.url).toBe('https://nas:8920');
    expect(resolveServerAddress('nas:9443', 'https')?.url).toBe('https://nas:9443');
    expect(resolveServerAddress('media.example', 'http')?.url).toBe('http://media.example:8096');
    expect(resolveServerAddress('https://nas', 'http')).toEqual({
      url: 'https://nas', protocol: 'https', port: 443, explicit: true,
    });
  });

  it.each(['', ' ', 'http://', 'https//nas', '://nas', 'ftp://server', 'host:0',
    'host:65536', 'nas:', 'nas:bad', '192.168.1', '192.168.1.999', 'bad host',
    'user:password@host', 'https://user@host', 'host?token=1', 'server#hash',
    'https:///bad', 'host\\other', '[::1', '//nas'])('rejects %s', input => {
    expect(resolveServerAddress(input)).toBeNull();
  });
});
