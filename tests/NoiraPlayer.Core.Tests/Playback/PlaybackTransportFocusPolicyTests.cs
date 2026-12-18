using NoiraPlayer.Core.Playback;
using Xunit;

namespace NoiraPlayer.Core.Tests.Playback;

public sealed class PlaybackTransportFocusPolicyTests
{
    [Fact]
    public void Default_Target_Uses_Pause_While_Playing()
    {
        var target = PlaybackTransportFocusPolicy.GetDefaultTarget(
            PlaybackState.Playing,
            pauseEnabled: true,
            resumeEnabled: false,
            seekBackEnabled: true,
            seekForwardEnabled: true,
            moreEnabled: true,
            stopEnabled: true);

        Assert.Equal(PlaybackTransportFocusTarget.Pause, target);
    }

    [Fact]
    public void Default_Target_Uses_Resume_While_Paused()
    {
        var target = PlaybackTransportFocusPolicy.GetDefaultTarget(
            PlaybackState.Paused,
            pauseEnabled: false,
            resumeEnabled: true,
            seekBackEnabled: true,
            seekForwardEnabled: true,
            moreEnabled: true,
            stopEnabled: true);

        Assert.Equal(PlaybackTransportFocusTarget.Resume, target);
    }

    [Fact]
    public void Right_Follows_Visual_Order_And_Stops_At_More()
    {
        var targets = Walk(
            PlaybackTransportFocusTarget.Pause,
            PlaybackTransportFocusDirection.Right,
            steps: 5,
            pauseEnabled: true,
            resumeEnabled: false);

        Assert.Equal(
            new[]
            {
                PlaybackTransportFocusTarget.SeekBack,
                PlaybackTransportFocusTarget.SeekForward,
                PlaybackTransportFocusTarget.Stop,
                PlaybackTransportFocusTarget.More,
                PlaybackTransportFocusTarget.More
            },
            targets);
    }

    [Fact]
    public void Left_Follows_Visual_Order_And_Stops_At_Resume()
    {
        var targets = Walk(
            PlaybackTransportFocusTarget.More,
            PlaybackTransportFocusDirection.Left,
            steps: 5,
            pauseEnabled: false,
            resumeEnabled: true);

        Assert.Equal(
            new[]
            {
                PlaybackTransportFocusTarget.Stop,
                PlaybackTransportFocusTarget.SeekForward,
                PlaybackTransportFocusTarget.SeekBack,
                PlaybackTransportFocusTarget.Resume,
                PlaybackTransportFocusTarget.Resume
            },
            targets);
    }

    [Fact]
    public void Move_Skips_Disabled_Middle_Targets_In_Visual_Order()
    {
        var movingRight = PlaybackTransportFocusPolicy.Move(
            PlaybackTransportFocusTarget.Pause,
            PlaybackTransportFocusDirection.Right,
            pauseEnabled: true,
            resumeEnabled: false,
            seekBackEnabled: false,
            seekForwardEnabled: true,
            moreEnabled: true,
            stopEnabled: true);
        var movingLeft = PlaybackTransportFocusPolicy.Move(
            PlaybackTransportFocusTarget.More,
            PlaybackTransportFocusDirection.Left,
            pauseEnabled: true,
            resumeEnabled: false,
            seekBackEnabled: true,
            seekForwardEnabled: true,
            moreEnabled: true,
            stopEnabled: false);

        Assert.Equal(PlaybackTransportFocusTarget.SeekForward, movingRight);
        Assert.Equal(PlaybackTransportFocusTarget.SeekForward, movingLeft);
    }

    private static PlaybackTransportFocusTarget[] Walk(
        PlaybackTransportFocusTarget start,
        PlaybackTransportFocusDirection direction,
        int steps,
        bool pauseEnabled,
        bool resumeEnabled)
    {
        var targets = new PlaybackTransportFocusTarget[steps];
        var current = start;
        for (var index = 0; index < steps; index++)
        {
            current = PlaybackTransportFocusPolicy.Move(
                current,
                direction,
                pauseEnabled,
                resumeEnabled,
                seekBackEnabled: true,
                seekForwardEnabled: true,
                moreEnabled: true,
                stopEnabled: true);
            targets[index] = current;
        }

        return targets;
    }
}
