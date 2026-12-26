using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading.Tasks;
using NoiraPlayer.Core.Emby;

namespace NoiraPlayer.Core.Playback;

// Owned by one launch on the UI thread. Never open a stream from preview data.
// A picker edit replaces intent, it never starts a concurrent backend command.
public sealed class PlaybackOpeningSelection
{
    private readonly string _item, _language;
    private readonly long _ticks;
    private IReadOnlyList<EmbyMediaSource> _sources;
    private string _source;
    private bool _explicitSource;
    private int? _audio, _subtitle;
    private int _revision;
    public PlaybackDescriptor? Menu { get; private set; }

    public PlaybackOpeningSelection(string item, long ticks, string source, int? audio, int? subtitle,
        string language, IReadOnlyList<EmbyMediaSource> preview, bool requireMediaSource = false)
    {
        (_item, _ticks, _source, _audio, _subtitle, _sources) = (item, ticks, source, audio, subtitle, preview);
        _language = string.IsNullOrWhiteSpace(language) ? SubtitleSelection.UiLanguage : language;
        _explicitSource = requireMediaSource;
        if (preview.Count > 0) Refresh();
    }

    public void SelectSource(string id)
    {
        if (_source == id || !PlaybackOrchestrator.SelectableSources(_sources).Any(s => s.Id == id)) return;
        _source = id;
        _explicitSource = true;
        _audio = null;
        if (_subtitle != -1) _subtitle = null;
        Refresh();
    }

    public void SelectTrack(string source, EmbyStreamKind kind, int? index)
    {
        if (Menu == null || source != Menu.MediaSource.Id) return;
        if (index.HasValue && !Menu.MediaSource.Streams.Any(t => t.Kind == kind && t.Index == index &&
            (kind != EmbyStreamKind.Subtitle || SubtitleSelection.IsSupported(t)))) return;
        _source = source;
        if (kind == EmbyStreamKind.Audio) _audio = index;
        else if (kind == EmbyStreamKind.Subtitle) _subtitle = index ?? -1;
        else return;
        Refresh();
    }

    private void Refresh()
    {
        Menu = PlaybackOrchestrator.ResolveSelection(_item, _sources, _ticks, _source, _audio, _subtitle, _language);
        _revision++;
    }

    public async Task OpenAsync(PlaybackOrchestrator player, IReadOnlyList<EmbyMediaSource> verified,
        Action refreshMenu, Func<bool> leaving)
    {
        if (verified.Count == 0) throw new InvalidOperationException("No playable versions.");
        // The server can replace preview data while the picker is on screen.
        // A launch preference may fall back, but a user's choice must be unique.
        if (_explicitSource && !PlaybackOrchestrator.SelectableSources(verified).Any(s => s.Id == _source))
            throw new InvalidOperationException("The requested media source is unavailable.");
        _sources = verified;
        Refresh();
        refreshMenu();
        var reopen = true;
        while (!leaving())
        {
            var revision = _revision;
            var target = Menu!;
            var current = player.CurrentDescriptor;
            if (reopen || current == null || current.MediaSource.Id != target.MediaSource.Id)
            {
                try
                {
                    await player.StartAsync(_item, verified, _ticks, target.MediaSource.Id,
                        target.AudioStreamIndex, _subtitle == -1 ? -1 : target.SubtitleStreamIndex, _language);
                }
                catch (Exception) when (!leaving() && target.MediaSource.Id != Menu!.MediaSource.Id)
                {
                    // The user already chose a different version while the old one was opening.
                    continue;
                }
                if (revision == _revision || leaving()) return;
                reopen = player.CurrentDescriptor == null;
                if (reopen && target.MediaSource.Id == Menu!.MediaSource.Id) return;
                continue;
            }
            if (current.AudioStreamIndex != target.AudioStreamIndex)
            {
                await player.SwitchAudioStreamAsync(target.AudioStreamIndex);
                if (leaving() || player.CurrentDescriptor == null) return;
                if (revision != _revision) continue;
            }
            if (player.CurrentDescriptor?.SubtitleStreamIndex != target.SubtitleStreamIndex)
                await player.SwitchSubtitleStreamAsync(target.SubtitleStreamIndex);
            if (revision == _revision || player.CurrentDescriptor == null) return;
        }
    }
}
