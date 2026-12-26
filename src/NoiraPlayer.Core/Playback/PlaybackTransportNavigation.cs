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
    public bool CanEnterDrawer(int generation, bool editing, int? focused, int target) =>
        DrawerOrigin.HasValue && generation == DrawerGeneration && !editing && target >= 0 &&
        (!focused.HasValue || focused == target);

    // A background operation may ask a follow-up question only if the user has
    // not opened (or opened and dismissed) a different interaction since then.
    public bool CanPresentFollowUp(int generation) => !DrawerOrigin.HasValue && generation == DrawerGeneration;

    public void Focus(PlaybackTransportFocusTarget? target)
    {
        if (DrawerOrigin.HasValue && target.HasValue) return;
        if (target == Current) return;
        if (target is null or PlaybackTransportFocusTarget.Timeline or PlaybackTransportFocusTarget.Stop ||
            Current is PlaybackTransportFocusTarget.Timeline or PlaybackTransportFocusTarget.Stop)
            _heldDirection = null;
        Current = target;
        if (target is not (PlaybackTransportFocusTarget.Timeline or PlaybackTransportFocusTarget.Stop))
            _lastButton = target;
    }

    public PlaybackTransportFocusTarget VerticalTarget(bool up, PlaybackTransportFocusPolicy controls) =>
        controls.VerticalTarget(Current, _lastButton, up);

    public PlaybackHorizontalAction RouteHorizontal(PlaybackTransportFocusDirection direction, InputPhase phase)
    {
        if (phase == InputPhase.Released || Current is null or PlaybackTransportFocusTarget.Stop)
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
