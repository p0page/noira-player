using NoiraPlayer.Core.Input;
using NoiraPlayer.Core.Playback;
using Xunit;
using Direction = NoiraPlayer.Core.Playback.PlaybackTransportFocusDirection;
using Target = NoiraPlayer.Core.Playback.PlaybackTransportFocusTarget;

namespace NoiraPlayer.Core.Tests.Playback;

public sealed class PlaybackTransportNavigationTests
{
    private readonly PlaybackTransportNavigation _navigation = new();

    [Theory]
    [InlineData(Target.Audio, PlaybackMoreDrawerFocusTarget.Audio, true)]
    [InlineData(Target.Subtitles, PlaybackMoreDrawerFocusTarget.Subtitles, true)]
    [InlineData(Target.Source, PlaybackMoreDrawerFocusTarget.Source, true)]
    [InlineData(Target.More, PlaybackMoreDrawerFocusTarget.Source, false)]
    public void Drawer_Owns_Focus_And_Returns_To_Its_Opener(
        Target origin, PlaybackMoreDrawerFocusTarget expected, bool activate)
    {
        _navigation.Focus(origin);
        _navigation.OpenDrawer(origin);
        var generation = _navigation.DrawerGeneration;
        _navigation.OpenDrawer(Target.More);
        _navigation.Focus(Target.Pause);
        Assert.Null(_navigation.Current);
        Assert.Equal(PlaybackHorizontalAction.Consume, Right());
        Assert.True(_navigation.CanEnterDrawer(generation, false, null, expected));
        Assert.True(_navigation.CanEnterDrawer(generation, false, expected, expected));
        Assert.False(_navigation.CanEnterDrawer(generation, true, expected, expected));
        Assert.False(_navigation.CanEnterDrawer(generation, false, PlaybackMoreDrawerFocusTarget.Info, expected));
        Assert.Equal((expected, activate), PlaybackMoreDrawerFocusPolicy.Entry(_navigation.DrawerOrigin, true, true, true));
        Assert.Equal(origin, _navigation.CloseDrawer(Target.Pause));
        _navigation.OpenDrawer(origin);
        Assert.False(_navigation.CanEnterDrawer(generation, false, expected, expected));
    }

    [Fact]
    public void Missing_Audio_Does_Not_Activate_The_Fallback_Picker()
    {
        Assert.Equal((PlaybackMoreDrawerFocusTarget.Source, false),
            PlaybackMoreDrawerFocusPolicy.Entry(Target.Audio, true, false, false));
    }

    [Fact]
    public void Switching_From_Audio_To_Subtitles_Ignores_Delayed_Audio_Focus()
    {
        _navigation.Focus(Target.Audio);
        _navigation.OpenDrawer(Target.Audio);
        var audio = _navigation.DrawerGeneration;
        Assert.Equal(Target.Audio, _navigation.CloseDrawer(Target.Pause));
        _navigation.Focus(Target.Subtitles);
        _navigation.OpenDrawer(Target.Subtitles);
        Assert.False(_navigation.CanEnterDrawer(audio, false, null, PlaybackMoreDrawerFocusTarget.Audio));
        Assert.True(_navigation.CanEnterDrawer(_navigation.DrawerGeneration, false, null, PlaybackMoreDrawerFocusTarget.Subtitles));
        Assert.Equal(Target.Subtitles, _navigation.CloseDrawer(Target.Pause));
    }

    private void Vertical(bool up, bool seekable = true) =>
        _navigation.Focus(_navigation.VerticalTarget(up, seekable, Target.Pause));

    private PlaybackHorizontalAction Right(InputPhase phase = InputPhase.Pressed)
    {
        var action = _navigation.RouteHorizontal(Direction.Right, phase);
        if (action == PlaybackHorizontalAction.MoveFocus)
            _navigation.Focus(PlaybackTransportFocusPolicy.Move(_navigation.Current!.Value, Direction.Right,
                true, false, true, true, true, true, true, true, true));
        return action;
    }

    [Theory]
    [InlineData(Target.Subtitles)]
    [InlineData(Target.Pause)]
    [InlineData(Target.Audio)]
    public void Timeline_Remains_The_Sole_Target_Until_Down_Restores_The_Previous_Button(Target origin)
    {
        _navigation.Focus(origin);
        Vertical(up: true);
        Assert.Equal(Target.Timeline, _navigation.Current);
        Assert.Equal(PlaybackHorizontalAction.Seek, Right());
        Assert.Equal(PlaybackHorizontalAction.Seek, Right(InputPhase.Repeated));
        Assert.Equal(PlaybackHorizontalAction.Consume, Right(InputPhase.Released));
        Vertical(up: true);
        Assert.Equal(PlaybackHorizontalAction.Seek, _navigation.RouteHorizontal(Direction.Left, InputPhase.Pressed));
        Assert.Equal(Target.Timeline, _navigation.Current);
        Vertical(up: false);
        Assert.Equal(origin, _navigation.Current);
    }

    [Fact]
    public void Held_Right_Cannot_Leak_From_Seeking_Into_Settings_Or_From_Buttons_Into_Seeking()
    {
        _navigation.Focus(Target.SeekForward);
        Assert.Equal(PlaybackHorizontalAction.MoveFocus, Right());
        Assert.Equal(Target.Subtitles, _navigation.Current);
        Vertical(up: true);
        Assert.Equal(PlaybackHorizontalAction.Consume, Right(InputPhase.Repeated));
        Assert.Equal(PlaybackHorizontalAction.Seek, Right());
        Vertical(up: false);
        Assert.Equal(PlaybackHorizontalAction.Consume, Right(InputPhase.Repeated));
        Assert.Equal(Target.Subtitles, _navigation.Current);
        Assert.Equal(PlaybackHorizontalAction.MoveFocus, Right());
        Assert.Equal(Target.More, _navigation.Current);
    }

    [Fact]
    public void Pointer_And_Tab_Can_Focus_Timeline_Directly_Without_Losing_The_Return_Target()
    {
        _navigation.Focus(Target.Subtitles);
        _navigation.Focus(Target.Timeline);
        _navigation.Focus(Target.Timeline);
        Assert.Equal(PlaybackHorizontalAction.Seek, Right());
        Vertical(up: false);
        Assert.Equal(Target.Subtitles, _navigation.Current);
    }

    [Fact]
    public void Nonseekable_Playback_Stays_On_Buttons()
    {
        _navigation.Focus(Target.Audio);
        Vertical(up: true, seekable: false);
        Assert.Equal(Target.Audio, _navigation.Current);
        Assert.Equal(PlaybackHorizontalAction.MoveFocus, Right());
    }

    [Fact]
    public void Hiding_The_Strip_Releases_Focus_And_Drops_Old_Repeats()
    {
        _navigation.Focus(Target.Subtitles);
        Vertical(up: true);
        Assert.Equal(PlaybackHorizontalAction.Seek, Right());
        _navigation.Focus(null);
        Assert.Null(_navigation.Current);
        Assert.Equal(PlaybackHorizontalAction.Consume, Right(InputPhase.Repeated));
        _navigation.Focus(Target.Pause);
        Assert.Equal(PlaybackHorizontalAction.Consume, Right(InputPhase.Repeated));
        Assert.Equal(Target.Pause, _navigation.Current);
    }

    [Fact]
    public void Releasing_An_Old_Direction_Does_Not_Stop_A_New_Hold()
    {
        _navigation.Focus(Target.Timeline);
        _navigation.RouteHorizontal(Direction.Left, InputPhase.Pressed);
        Assert.Equal(PlaybackHorizontalAction.Seek, Right());
        _navigation.RouteHorizontal(Direction.Left, InputPhase.Released);
        Assert.Equal(PlaybackHorizontalAction.Seek, Right(InputPhase.Repeated));
        Right(InputPhase.Released);
        Assert.Equal(PlaybackHorizontalAction.Consume, Right(InputPhase.Repeated));
    }

    [Fact]
    public void Repeats_Move_Along_One_Row_And_Stop_At_The_Edge()
    {
        _navigation.Focus(Target.Pause);
        Right();
        Right(InputPhase.Repeated);
        Assert.Equal(Target.Subtitles, _navigation.Current);
        Right(InputPhase.Repeated);
        Right(InputPhase.Repeated);
        Assert.Equal(Target.More, _navigation.Current);
    }
}
