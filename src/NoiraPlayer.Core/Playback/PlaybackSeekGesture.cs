using System;
using NoiraPlayer.Core.Input;

namespace NoiraPlayer.Core.Playback;

public enum SeekPreviewDecisionKind { None, Commit }
public readonly record struct SeekPreviewDecision(SeekPreviewDecisionKind Kind, long PositionTicks);
public enum SeekProfile { Standard, Fast }

// One edit, one origin and one pending commit, independent of overlay visibility.
// The integral is evaluated from the press, never accumulated from repeat events.
public sealed class PlaybackSeekGesture
{
    public const int TapSeconds = 10;
    public const long TapDelayMs = 500;
    private const long HoldMs = InputRepeatState.InitialRepeatDelayMilliseconds;
    private int _direction;
    private SeekProfile _profile;
    private long _pressedAt, _baseTicks, _origin;
    private long? _commitAt;

    public bool IsHeld => _direction != 0;
    public bool IsPreviewing { get; private set; }
    public bool HasPendingTarget => IsHeld || IsPreviewing || _commitAt.HasValue;
    public bool HasDeadline => _commitAt.HasValue && !IsHeld;
    public long TargetTicks { get; private set; }

    // A released tap needs just one wake. Held previews and overdue edits
    // blocked by another command or pointer capture still need a short tick.
    public long? NextWakeDelayMs(long nowMs)
    {
        const long tickMs = 32;
        if (IsHeld) return tickMs;
        if (_commitAt is not long deadline) return null;
        return deadline > nowMs ? deadline - nowMs : tickMs;
    }

    public void Handle(int direction, InputPhase phase, long nowMs,
        long positionTicks, long durationTicks, bool previewOnly = false, SeekProfile profile = SeekProfile.Standard)
    {
        if (phase == InputPhase.Pressed)
        {
            if (IsHeld) Advance(nowMs, durationTicks);
            if (!HasPendingTarget) _origin = TargetTicks = positionTicks;
            _direction = direction;
            _profile = profile;
            _pressedAt = nowMs;
            _commitAt = null;
            IsPreviewing |= previewOnly;
            var step = profile == SeekProfile.Fast ? 60 : IsPreviewing ? 2 : TapSeconds;
            _baseTicks = TargetTicks = Clamp(TargetTicks + direction * step * TimeSpan.TicksPerSecond, durationTicks);
            return;
        }
        if (direction != _direction || profile != _profile) return;
        Advance(nowMs, durationTicks);
        if (phase != InputPhase.Released) return;
        _direction = 0;
        if (!IsPreviewing && TargetTicks != _origin) _commitAt = nowMs + TapDelayMs;
    }

    public void Advance(long nowMs, long durationTicks)
    {
        var ms = nowMs - _pressedAt;
        if (!IsHeld || ms < HoldMs) return;
        IsPreviewing = true;
        bool fast = _profile == SeekProfile.Fast;
        long distanceMs =
            (Math.Min(ms, 1000) - HoldMs) * (fast ? 60 : 10) +
            Math.Clamp(ms - 1000, 0, 1000) * (fast ? 120 : 30) +
            Math.Clamp(ms - 2000, 0, 1000) * (fast ? 180 : 90) +
            Math.Clamp(ms - 3000, 0, 1000) * (fast ? 300 : 180) +
            Math.Max(ms - 4000, 0) * (fast ? 450 : 300);
        TargetTicks = Clamp(_baseTicks + _direction * distanceMs * TimeSpan.TicksPerMillisecond, durationTicks);
    }

    public void MoveTo(long target, long positionTicks, long durationTicks, long nowMs)
    {
        if (!HasPendingTarget) _origin = positionTicks;
        Cancel();
        TargetTicks = Clamp(target, durationTicks);
        if (TargetTicks != _origin) _commitAt = nowMs + TapDelayMs;
    }

    private static long Clamp(long ticks, long duration) =>
        Math.Clamp(ticks, 0, duration > 0 ? duration : long.MaxValue);

    public void Tap(int direction, long nowMs, long positionTicks, long durationTicks)
    {
        Handle(direction, InputPhase.Pressed, nowMs, positionTicks, durationTicks);
        Handle(direction, InputPhase.Released, nowMs, positionTicks, durationTicks);
    }

    public void Confirm(long positionTicks)
    {
        Cancel();
        _origin = TargetTicks = positionTicks;
        _commitAt = 0;
    }

    public void Cancel()
    {
        _commitAt = null;
        _direction = 0;
        IsPreviewing = false;
    }

    // Keep the latest preview editable while the previous native seek drains.
    public SeekPreviewDecision TakeDue(long nowMs, bool busy)
    {
        if (busy || !HasDeadline || nowMs < _commitAt) return default;
        Cancel();
        return new(SeekPreviewDecisionKind.Commit, TargetTicks);
    }
}
