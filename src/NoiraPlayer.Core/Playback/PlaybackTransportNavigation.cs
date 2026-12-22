using NoiraPlayer.Core.Input;

namespace NoiraPlayer.Core.Playback;

public enum PlaybackHorizontalAction { Consume, MoveFocus, Seek }

// One owner for the visible strip. A seek preview is a value being edited,
// never a second focus or a reason to change the meaning of a button press.
public sealed class PlaybackTransportNavigation
{
    public PlaybackTransportFocusTarget? DrawerOrigin { get; private set; }
    public int DrawerGeneration { get; private set; }
    public PlaybackTransportFocusTarget? Current { get; private set; }
    private PlaybackTransportFocusTarget? _lastButton;
    private PlaybackTransportFocusDirection? _heldDirection;

    public void OpenDrawer(PlaybackTransportFocusTarget origin)
    {
        if (DrawerOrigin.HasValue) return;
        DrawerOrigin = origin;
        DrawerGeneration++;
        Focus(null);
    }

    public PlaybackTransportFocusTarget CloseDrawer(PlaybackTransportFocusTarget fallback)
    {
        var target = DrawerOrigin ?? fallback;
        DrawerOrigin = null;
        DrawerGeneration++;
        return target;
    }

    // Dispatcher callbacks must not reopen a picker after a close/reopen or
    // after a different control has already taken ownership.
    public bool CanEnterDrawer(int generation, bool editing, PlaybackMoreDrawerFocusTarget? focused,
        PlaybackMoreDrawerFocusTarget target) =>
        DrawerOrigin.HasValue && generation == DrawerGeneration && !editing &&
        (!focused.HasValue || focused == target);

    public void Focus(PlaybackTransportFocusTarget? target)
    {
        if (DrawerOrigin.HasValue && target.HasValue) return;
        if (target == Current) return;
        if (target == null || target == PlaybackTransportFocusTarget.Timeline ||
            Current == PlaybackTransportFocusTarget.Timeline)
            _heldDirection = null;
        Current = target;
        if (target != PlaybackTransportFocusTarget.Timeline) _lastButton = target;
    }

    public PlaybackTransportFocusTarget VerticalTarget(bool up, bool seekable,
        PlaybackTransportFocusTarget fallback)
    {
        if (up && seekable) return PlaybackTransportFocusTarget.Timeline;
        if (!up && Current == PlaybackTransportFocusTarget.Timeline) return _lastButton ?? fallback;
        return Current ?? fallback;
    }

    public PlaybackHorizontalAction RouteHorizontal(PlaybackTransportFocusDirection direction, InputPhase phase)
    {
        if (phase == InputPhase.Released || Current == null)
        {
            if (_heldDirection == direction) _heldDirection = null;
            return PlaybackHorizontalAction.Consume;
        }

        // Crossing rows while holding a key requires a fresh press on that row.
        if (phase == InputPhase.Pressed) _heldDirection = direction;
        if (_heldDirection != direction) return PlaybackHorizontalAction.Consume;
        return Current == PlaybackTransportFocusTarget.Timeline
            ? PlaybackHorizontalAction.Seek
            : PlaybackHorizontalAction.MoveFocus;
    }
}
