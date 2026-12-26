using System;
using System.Collections.Generic;
using System.Linq;
using NoiraPlayer.Core.Emby;
using Target = NoiraPlayer.Core.Playback.PlaybackTransportFocusTarget;

namespace NoiraPlayer.Core.Playback;

// The shortcut and the settings field read the same snapshot. A track index
// belongs to one source only, even when two versions have identical labels.
public sealed class PlaybackTrackMenu
{
    public sealed record Option(string SourceId, int? StreamIndex, string Label)
    {
        public override string ToString() => Label;
    }

    private PlaybackTrackMenu(Target target, Option[] items, int selectedIndex)
    {
        TargetButton = target;
        Items = items;
        SelectedIndex = selectedIndex;
    }

    public Target TargetButton { get; }
    public IReadOnlyList<Option> Items { get; }
    public int SelectedIndex { get; }
    public bool HasAlternative => Items.Count > (SelectedIndex < 0 ? 0 : 1);

    public string Key(int index)
    {
        var item = Items[index];
        return TargetButton == Target.Source ? item.SourceId : $"{item.SourceId}:{item.StreamIndex}";
    }

    public static PlaybackTrackMenu Sources(IReadOnlyList<EmbyMediaSource> sources,
        string current, Func<EmbyMediaSource, string> label)
    {
        var items = sources.Select(source => new Option(source.Id, null, label(source))).ToArray();
        return new(Target.Source, items, Array.FindIndex(items, item => item.SourceId == current));
    }

    public static PlaybackTrackMenu Streams(Target target, PlaybackDescriptor descriptor,
        string defaultLabel, Func<EmbyMediaStream, string> label)
    {
        var source = descriptor.MediaSource;
        var streams = target switch
        {
            Target.Audio => source.AudioStreams,
            Target.Subtitles => source.SubtitleStreams.Where(SubtitleSelection.IsSupported),
            _ => throw new ArgumentOutOfRangeException(nameof(target))
        };
        var selected = target == Target.Audio ? descriptor.AudioStreamIndex : descriptor.SubtitleStreamIndex;
        var items = streams.Select(track => new Option(source.Id, track.Index, label(track)))
            .Prepend(new Option(source.Id, null, defaultLabel)).ToArray();
        return new(target, items, Math.Max(0, Array.FindIndex(items, item => item.StreamIndex == selected)));
    }
}
