using System;
using System.Threading.Tasks;
using NoiraPlayer.Core.Emby;
using Xunit;

namespace NoiraPlayer.Core.Tests.Emby;

public class PlaybackInfoHandoffTests
{
    private const string Path = "Items/movie/PlaybackInfo?UserId=user";
    private static EmbySession Session() => new() { ServerUrl = "https://example.invalid", UserId = "user", AccessToken = "fixture" };

    [Fact]
    public async Task Shares_only_matching_unfiltered_fresh_requests_including_in_flight()
    {
        var session = Session();
        var pending = new TaskCompletionSource<EmbyMetadataResponse>();
        var now = Environment.TickCount64;
        Assert.Null(PlaybackInfoHandoff.Capture(session, Path + "&MediaSourceId=a", pending.Task, now));
        var handoff = PlaybackInfoHandoff.Capture(session, Path, pending.Task, now)!;
        Assert.False(handoff.Matches(session, "other", now));
        Assert.False(handoff.Matches(session, "movie", now + 15000));
        var other = Session();
        other.AccessToken = "other";
        Assert.False(handoff.Matches(other, "movie", now));
        var result = handoff.ResolveAsync(session, "movie", new[] { new EmbyMediaSource { Id = "b" } }, "a");
        Assert.False(result.IsCompleted);
        pending.SetResult(new(200, "", """{"MediaSources":[{"Id":"a"},{"Id":"b"}]}""", 10, 50));
        Assert.Equal(2, (await result)!.Count);
    }

    [Theory]
    [InlineData(401, "{}")]
    [InlineData(200, "bad json")]
    [InlineData(200, """{"MediaSources":[{"Id":"a"}]}""")]
    public async Task Falls_back_for_incomplete_or_invalid_responses(int code, string body)
    {
        var session = Session();
        var handoff = PlaybackInfoHandoff.Capture(session, Path,
            Task.FromResult(new EmbyMetadataResponse(code, "", body, 10, 50)), Environment.TickCount64)!;
        Assert.Null(await handoff.ResolveAsync(session, "movie", new[] { new EmbyMediaSource { Id = "b" } }, "a"));
    }
}
