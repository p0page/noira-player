using System.Collections.Generic;

namespace NoiraPlayer.Core.Playback;

public enum PlaybackMoreDrawerFocusTarget
{
    Source, Audio, Subtitles, SubtitleEncoding, Info, Choice
}

public enum PlaybackMoreDrawerFocusDirection { Up, Down }

// Both settings fields and lists expose the rows in their actual visual order.
// Selection determines entry focus only. It never commits a change on entry.
public interface IPlaybackDrawerItem
{
    PlaybackMoreDrawerFocusTarget Kind { get; }
    bool Enabled { get; }
    bool Selected { get; }
    string? Key { get; }
}

public static class PlaybackMoreDrawerFocusPolicy
{
    public static (int Index, bool Activate) Entry(
        PlaybackTransportFocusTarget? origin, IReadOnlyList<IPlaybackDrawerItem> rows, string? preferredKey = null)
    {
        PlaybackMoreDrawerFocusTarget? picker = origin switch
        {
            PlaybackTransportFocusTarget.Source => PlaybackMoreDrawerFocusTarget.Source,
            PlaybackTransportFocusTarget.Audio => PlaybackMoreDrawerFocusTarget.Audio,
            PlaybackTransportFocusTarget.Subtitles => PlaybackMoreDrawerFocusTarget.Subtitles,
            _ => null
        };
        var fallback = -1;
        for (var i = 0; i < rows.Count; i++)
        {
            var row = rows[i];
            if (!row.Enabled) continue;
            if (preferredKey != null && row.Key == preferredKey) return (i, false);
            if (row.Kind == picker) return (i, true);
            if (fallback < 0 || row.Selected) fallback = i;
        }
        return (fallback, false);
    }

    public static int Move(int? current, PlaybackMoreDrawerFocusDirection direction,
        IReadOnlyList<IPlaybackDrawerItem> rows)
    {
        if (current is not { } index || index < 0 || index >= rows.Count || !rows[index].Enabled)
            return Entry(null, rows).Index;
        var delta = direction == PlaybackMoreDrawerFocusDirection.Down ? 1 : -1;
        for (var i = index + delta; i >= 0 && i < rows.Count; i += delta)
            if (rows[i].Enabled) return i;
        return index;
    }
}
