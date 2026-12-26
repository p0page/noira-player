using System;
using System.Collections.Generic;
using NoiraPlayer.Core.Playback;
using Xunit;
using Direction = NoiraPlayer.Core.Playback.PlaybackTransportFocusDirection;
using Target = NoiraPlayer.Core.Playback.PlaybackTransportFocusTarget;

namespace NoiraPlayer.Core.Tests.Playback;

public sealed class PlaybackTransportFocusPolicyTests
{
    private static PlaybackTransportFocusPolicy Controls(PlaybackState state, params Target[] enabled) =>
        new(state, target => Array.IndexOf(enabled, target) >= 0);

    [Theory]
    [InlineData(false)]
    [InlineData(true)]
    public void Retry_stays_reachable_and_left_of_the_first_action_does_not_exit_the_row(bool routes)
    {
        var controls = Controls(PlaybackState.Failed, Target.Stop, Target.More, Target.Retry,
            routes ? Target.Route : Target.Retry);
        Assert.Equal(Target.Retry, controls.GetDefaultTarget());
        var first = routes ? Target.Route : Target.Retry;
        Assert.Equal(first, controls.Move(Target.Retry, Direction.Left));
        Assert.Equal(first, controls.Move(first, Direction.Left));
        if (routes) Assert.Equal(Target.Retry, controls.Move(first, Direction.Right));
        Assert.Equal(Target.More, controls.Move(Target.Retry, Direction.Right));
        Assert.Equal(Target.Retry, controls.Move(Target.More, Direction.Left));
    }

    [Theory]
    [InlineData(false, false)]
    [InlineData(true, false)]
    [InlineData(false, true)]
    [InlineData(true, true)]
    public void Multiple_routes_keep_available_versions_and_recovery_reachable_in_both_directions(bool versions, bool failed)
    {
        var order = new List<Target> { Target.Route };
        if (versions) order.Add(Target.Source);
        if (failed) order.Add(Target.Retry);
        else order.AddRange([Target.SeekBack, Target.Pause, Target.SeekForward, Target.Audio, Target.Subtitles]);
        order.Add(Target.More);
        AssertActionOrder(failed ? PlaybackState.Failed : PlaybackState.Playing, order.ToArray());
    }

    [Theory]
    [InlineData(true, true, true, Target.Source)]
    [InlineData(false, true, true, Target.Subtitles)]
    [InlineData(false, true, false, Target.Audio)]
    [InlineData(false, false, false, Target.Stop)]
    public void Opening_Offers_Only_Available_Pickers(bool source, bool audio, bool subtitle, Target expected)
    {
        var controls = new PlaybackTransportFocusPolicy(PlaybackState.Opening, target => target switch
        {
            Target.Source => source,
            Target.Audio => audio,
            Target.Subtitles => subtitle,
            Target.Stop or Target.More => true,
            _ => false
        });
        Assert.Equal(expected, controls.GetDefaultTarget());
        var navigation = new PlaybackTransportNavigation();
        navigation.Focus(Target.Stop);
        Assert.Equal(expected == Target.Stop ? Target.More : expected, navigation.VerticalTarget(false, controls));
    }

    [Theory]
    [InlineData(PlaybackState.Playing, Target.Pause)]
    [InlineData(PlaybackState.Paused, Target.Resume)]
    public void Single_route_preserves_action_order_and_play_pause_entry(PlaybackState state, Target primary)
    {
        Target[] actions = [Target.Source, Target.Audio, Target.SeekBack, primary, Target.SeekForward, Target.Subtitles, Target.More];
        Assert.Equal(primary, Controls(state, actions).GetDefaultTarget());
        AssertActionOrder(state, actions);
    }

    [Theory]
    [InlineData(true, true)]
    [InlineData(true, false)]
    [InlineData(false, true)]
    [InlineData(false, false)]
    public void Source_Reachability_Agrees_With_The_Native_Picker(bool multipleVersions, bool audioEnabled)
    {
        var first = audioEnabled ? Target.Audio : Target.SeekBack;
        var controls = new PlaybackTransportFocusPolicy(PlaybackState.Playing, target => target switch
        {
            Target.Source => multipleVersions,
            Target.Audio => audioEnabled,
            Target.Pause or Target.SeekBack or Target.SeekForward or Target.More or Target.Stop => true,
            _ => false
        });
        var target = controls.Move(first, Direction.Left);
        Assert.Equal(multipleVersions ? Target.Source : first, target);

        var origin = multipleVersions ? target : Target.More;
        var rows = PlaybackMoreDrawerFocusPolicyTests.Settings(multipleVersions, audioEnabled, false);
        var (index, activate) = PlaybackMoreDrawerFocusPolicy.Entry(origin, rows);
        var field = rows[index].Kind;
        Assert.Equal(multipleVersions, activate);
        Assert.Equal(multipleVersions ? PlaybackMoreDrawerFocusTarget.Source :
            audioEnabled ? PlaybackMoreDrawerFocusTarget.Audio : PlaybackMoreDrawerFocusTarget.Info, field);
    }

    [Fact]
    public void Move_Skips_Disabled_Middle_Targets_In_Visual_Order()
    {
        AssertActionOrder(PlaybackState.Playing, [Target.Pause, Target.SeekForward, Target.More]);
    }

    private static void AssertActionOrder(PlaybackState state, Target[] order)
    {
        var controls = Controls(state, [Target.Stop, Target.Timeline, .. order]);
        foreach (var direction in new[] { Direction.Left, Direction.Right })
        {
            Assert.Equal(Target.Stop, controls.Move(Target.Stop, direction));
            Assert.Equal(Target.Timeline, controls.Move(Target.Timeline, direction));
        }
        for (var i = 0; i < order.Length; i++)
        {
            Assert.Equal(order[Math.Min(i + 1, order.Length - 1)], controls.Move(order[i], Direction.Right));
            Assert.Equal(order[Math.Max(i - 1, 0)], controls.Move(order[i], Direction.Left));
        }
    }
}
