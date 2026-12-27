using System.Collections.Generic;

namespace NoiraPlayer.Core.Playback;

public enum PlaybackMoreDrawerFocusTarget
{
    Source, Audio, Subtitles, SubtitleEncoding, AudioSync, Info, Choice,
    AudioDelay, SaveDelay, SetDelayDefault, FollowDefault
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
    public static int Entry(IReadOnlyList<IPlaybackDrawerItem> rows, string? preferredKey = null)
    {
        var fallback = -1;
        for (var i = 0; i < rows.Count; i++)
        {
            var row = rows[i];
            if (!row.Enabled) continue;
            if (preferredKey != null && row.Key == preferredKey) return i;
            if (fallback < 0 || row.Selected) fallback = i;
        }
        return fallback;
    }

    public static int Move(int? current, PlaybackMoreDrawerFocusDirection direction,
        IReadOnlyList<IPlaybackDrawerItem> rows)
    {
        if (current is not { } index || index < 0 || index >= rows.Count || !rows[index].Enabled)
            return Entry(rows);
        var delta = direction == PlaybackMoreDrawerFocusDirection.Down ? 1 : -1;
        for (var i = index + delta; i >= 0 && i < rows.Count; i += delta)
            if (rows[i].Enabled) return i;
        return index;
    }
}
