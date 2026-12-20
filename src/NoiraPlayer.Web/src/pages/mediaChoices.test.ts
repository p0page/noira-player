import { describe, expect, it } from 'vitest';
import type { MediaItem, MediaVersion } from '../types';
import { resolveSelection } from './mediaChoices';

const original: MediaVersion = {
  id: 'full',
  defaultSubtitle: 12,
  tracks: [
    { index: 2, kind: 'Audio' },
    { index: 6, kind: 'Audio', isDefault: true },
    { index: 12, kind: 'Subtitle' },
  ],
};
const alternate: MediaVersion = {
  id: 'cut',
  runtimeTicks: 100,
  tracks: [{ index: 12, kind: 'Audio' }],
};
const item: MediaItem = {
  id: 'title', name: 'Title', type: 'Movie', artwork: {},
  mediaSourceId: 'full', startPositionTicks: 40, versions: [original, alternate],
};

describe('source-specific playback choices', () => {
  it('previews the default but lets fresh PlaybackInfo resolve automatic subtitles', () => {
    expect(resolveSelection(item, {}).selectedSubtitle?.index).toBe(12);
    expect(resolveSelection(item, {}).playback()).toMatchObject({
      mediaSourceId: 'full', startPositionTicks: 40, audioStreamIndex: 6, subtitleStreamIndex: undefined,
    });
  });

  it('previews the UI language, preferring full subtitles over forced and respecting manual tracks', () => {
    const version: MediaVersion = { id: 'full', defaultSubtitle: 3, tracks: [
      { index: 3, kind: 'Subtitle', language: 'eng' },
      { index: 4, kind: 'Subtitle', language: 'chi', isForced: true },
      { index: 5, kind: 'Subtitle', language: 'zh-TW' },
      { index: 6, kind: 'Subtitle', language: 'und', title: '简英双语', external: true, codec: 'srt' },
    ] };
    const movie = { ...item, versions: [version] };
    expect(resolveSelection(movie, {}).selectedSubtitle?.index).toBe(6);
    expect(resolveSelection(movie, {}, 'zh-Hant').selectedSubtitle?.index).toBe(5);
    expect(resolveSelection(movie, {}, 'en-US').selectedSubtitle?.index).toBe(3);
    expect(resolveSelection(movie, { sourceId: 'full', subtitle: 3 }).playback().subtitleStreamIndex).toBe(3);
    expect(resolveSelection(movie, { sourceId: 'old', subtitle: -1 }).playback().subtitleStreamIndex).toBe(-1);
  });

  it('keeps an explicit subtitle-off choice on restart', () => {
    expect(resolveSelection(item, { sourceId: 'full', audio: 2, subtitle: -1 }).playback(0))
      .toMatchObject({ startPositionTicks: 0, audioStreamIndex: 2, subtitleStreamIndex: -1 });
  });

  it('discards stale and wrong-kind indices if PlaybackInfo replaces a version', () => {
    const refreshed = { ...item, versions: [alternate] };
    const launch = resolveSelection(refreshed, { sourceId: 'full', audio: 6, subtitle: 12 }).playback();
    expect(launch).toMatchObject({
      mediaSourceId: 'cut', runtimeTicks: 100, audioStreamIndex: 12, subtitleStreamIndex: undefined,
    });
  });

  it('still delegates to native resolution if a version is unknown', () => {
    const missing = { ...item, versions: [], mediaSourceId: undefined };
    expect(resolveSelection(missing, {}).playback()).toBe(missing);
  });
});
