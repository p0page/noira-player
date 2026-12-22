using System.Collections.Generic;
using NoiraPlayer.Core.Emby;

namespace NoiraPlayer.Core.Contracts;

// Display data only. No playback URL, session or backend descriptor comes from the Web.
public static class PlaybackPreview
{
    public static IReadOnlyList<EmbyMediaSource> FromVersions(List<Wire.MediaVersion>? versions)
    {
        var result = new List<EmbyMediaSource>();
        if (versions == null) return result;
        var seen = new HashSet<string>();
        foreach (var version in versions)
        {
            if (version == null || string.IsNullOrWhiteSpace(version.Id) || version.Tracks == null ||
                version.Tracks.Count > 512 || !seen.Add(version.Id)) continue;
            var source = new EmbyMediaSource
            {
                Id = version.Id, Name = version.Name ?? "", RunTimeTicks = version.RuntimeTicks ?? 0,
                DefaultSubtitleStreamIndex = version.DefaultSubtitle
            };
            var indices = new HashSet<(string, int)>();
            foreach (var track in version.Tracks)
            {
                if (track == null || track.Index < 0 || track.Kind is not ("Audio" or "Video" or "Subtitle") ||
                    !indices.Add((track.Kind, track.Index))) continue;
                if (track.Kind == "Video" && source.Width == 0)
                {
                    source.Width = track.Width ?? 0;
                    source.Height = track.Height ?? 0;
                }
                source.Streams.Add(new EmbyMediaStream {
                    Index = track.Index, Kind = track.Kind switch {
                        "Audio" => EmbyStreamKind.Audio, "Subtitle" => EmbyStreamKind.Subtitle, _ => EmbyStreamKind.Video },
                    DisplayTitle = track.Title ?? "", Codec = track.Codec ?? "", Language = track.Language ?? "",
                    IsExternal = track.External == true, IsTextSubtitleStream = track.IsText,
                    IsForced = track.IsForced, IsDefault = track.IsDefault
                });
            }
            result.Add(source);
        }
        return result;
    }
}
