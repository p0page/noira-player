using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading.Tasks;

namespace NoiraPlayer.Core.Emby;

// One host-owned GET, not a cache of past playback sessions. Only the exact
// unfiltered details request may be handed off, including while still in flight.
public sealed class PlaybackInfoHandoff
{
    private readonly string _server, _user, _token, _item;
    private readonly long _started;
    private readonly Task<EmbyMetadataResponse> _response;

    private PlaybackInfoHandoff(EmbySession session, string item, Task<EmbyMetadataResponse> response, long now)
    {
        (_server, _user, _token, _item) = (session.ServerUrl, session.UserId, session.AccessToken, item);
        _response = response;
        _started = now;
    }

    public static PlaybackInfoHandoff? Capture(EmbySession session, string path, Task<EmbyMetadataResponse> response, long now)
    {
        if (!path.StartsWith("Items/", StringComparison.Ordinal) || !EmbyWebPathPolicy.IsAllowed(session, path))
            return null;
        var parts = path.Split('?');
        var segments = parts[0].Split('/');
        if (parts.Length != 2 || segments.Length != 3 || segments[2] != "PlaybackInfo" ||
            !parts[1].StartsWith("UserId=", StringComparison.Ordinal) || parts[1].Contains('&')) return null;
        return new(session, Uri.UnescapeDataString(segments[1]), response, now);
    }

    public bool Matches(EmbySession session, string item, long now) =>
        now - _started is >= 0 and < 15000 && _item == item && _server == session.ServerUrl &&
        _user == session.UserId && _token == session.AccessToken;

    public async Task<IReadOnlyList<EmbyMediaSource>?> ResolveAsync(EmbySession session, string item,
        IReadOnlyList<EmbyMediaSource> preview, string selected)
    {
        if (!Matches(session, item, Environment.TickCount64)) return null;
        try
        {
            var response = await _response.ConfigureAwait(false);
            if (response.StatusCode != 200 || !Matches(session, item, Environment.TickCount64)) return null;
            var sources = EmbyApiClient.ParsePlaybackInfo(session, item, response.Body);
            if (sources.Count == 0 || sources.Any(s => string.IsNullOrWhiteSpace(s.Id)) ||
                (selected.Length > 0 && !sources.Any(s => s.Id == selected)) ||
                preview.Any(p => !sources.Any(s => s.Id == p.Id))) return null;
            return sources;
        }
        catch (Exception ex) when (ex is System.Net.Http.HttpRequestException or OperationCanceledException
            or System.Text.Json.JsonException or InvalidOperationException or FormatException or System.IO.IOException)
        {
            return null;
        }
    }
}
