#if DEBUG
using System;
using System.Collections.Generic;
using NoiraPlayer.App.Services;
using Xunit;

namespace NoiraPlayer.Core.Tests.PlaybackQuality;

public sealed class SavedHarnessProgressTests
{
    [Fact]
    public void Explicit_qa_resume_needs_the_exact_observed_position_or_its_own_later_stop()
    {
        const long start = 320_000_000;
        bool Allowed(long position, long stop = 0) =>
            SavedHarnessProgress.CanRestart(stop, position, null, null, "movie", "cut", start);
        Assert.True(Allowed(start));
        Assert.False(Allowed(0));
        Assert.False(Allowed(start - 1));
        Assert.False(Allowed(start + 1));
        Assert.False(Allowed(start + 1, start - 1));
        Assert.False(Allowed(start - 1, start + 1));
        Assert.True(Allowed(start + 600_000_000, start + 599_000_000));
        Assert.False(Allowed(start + 600_000_000, start + 500_000_000));
        Assert.False(SavedHarnessProgress.CanRestart(0, start, new Dictionary<string, object>(),
            Guid.NewGuid().ToString("N"), "movie", "cut", start));
    }

    [Fact]
    public void Matching_server_time_alone_never_authorizes_replaying_another_saved_account()
    {
        var settings = new Dictionary<string, object>();
        var account = Guid.NewGuid().ToString("N");
        var other = Guid.NewGuid().ToString("N");
        const long clock = 620_000_000;
        bool CanRestart(string? owner, long expected = clock, long current = clock,
            string item = "movie", string source = "cut") =>
            SavedHarnessProgress.CanRestart(expected, current, settings, owner, item, source);

        Assert.False(CanRestart(account)); // No ownership evidence for a legacy receipt.
        SavedHarnessProgress.Record(settings, account, "movie", "cut", clock);
        Assert.True(CanRestart(account, current: clock + 20_000_000));
        Assert.False(CanRestart(account, current: clock + 20_000_001));
        Assert.False(CanRestart(other));
        Assert.False(CanRestart(null));
        Assert.False(CanRestart(account, item: "other"));
        Assert.False(CanRestart(account, source: "other"));
        Assert.False(CanRestart(account, expected: clock + 1));
        Assert.Single(settings);

        SavedHarnessProgress.Record(settings, other, "movie", "cut", clock);
        Assert.False(CanRestart(account));
        Assert.True(CanRestart(other));
        Assert.Single(settings);
    }

    [Fact]
    public void Protected_one_shot_logins_still_require_a_matching_clock()
    {
        Assert.True(SavedHarnessProgress.CanRestart(60_000_000, 60_000_000, null, null, "movie", "cut"));
        Assert.False(SavedHarnessProgress.CanRestart(0, 1000, null, null, "movie", "cut"));
        Assert.False(SavedHarnessProgress.CanRestart(60_000_000, 90_000_000, null, null, "movie", "cut"));
    }
}
#endif
