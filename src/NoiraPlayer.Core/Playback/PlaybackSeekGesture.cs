using System;
using NoiraPlayer.Core.Input;

namespace NoiraPlayer.Core.Playback;

// Short taps accumulate until quiet. Once held, only explicit confirmation seeks.
// Rate-limit repeats by elapsed time so a keyboard and a D-pad scrub alike.
public sealed class PlaybackSeekGesture
{
    public const int TapSeconds = 10;
    public const long TapDelayMs = 500;
    private const int FineSeconds = 2;
    private const long StepIntervalMs = 230;
    private const long RepeatGapMs = 4 * InputRepeatState.RepeatIntervalMilliseconds;
    private int _heldDirection;
    private long _pressedAt;
    private long _lastInputAt;
    private long _lastMove;
    private long? _commitAt;
    private long _origin;

    public bool IsPreviewing { get; private set; }
    public bool HasPendingTarget => IsPreviewing || _commitAt.HasValue;
    public bool HasDeadline => _commitAt.HasValue && _heldDirection == 0;
    public long TargetTicks { get; private set; }

    public void Handle(int direction, InputPhase phase, long nowMs,
        long positionTicks, long durationTicks, bool previewOnly = false)
    {
        // A stalled input stream can resume without a release/press pair.
        // Measure incoming repeats, including those filtered by the step limiter.
        if (phase != InputPhase.Pressed && direction != _heldDirection) return;
        var resumed = phase == InputPhase.Repeated && nowMs - _lastInputAt >= RepeatGapMs;
        _lastInputAt = nowMs;
        if (phase == InputPhase.Pressed || resumed)
        {
            _heldDirection = direction;
            _pressedAt = nowMs;
            _lastMove = nowMs;
            if (!HasPendingTarget) _origin = TargetTicks = positionTicks;
            IsPreviewing |= previewOnly || resumed;
            if (IsPreviewing)
            {
                _commitAt = null;
                Move(direction * FineSeconds, durationTicks);
            }
        }
        else
        {
            var held = nowMs - _pressedAt;
            if (phase == InputPhase.Released)
            {
                _heldDirection = 0;
                if (!IsPreviewing)
                {
                    if (held >= InputRepeatState.InitialRepeatDelayMilliseconds)
                    {
                        // Released at the long-press threshold, before the first repeat.
                        IsPreviewing = true;
                        Move(direction * FineSeconds, durationTicks);
                        _commitAt = null;
                        return;
                    }
                    Move(direction * TapSeconds, durationTicks);
                    _commitAt = TargetTicks == _origin ? null : nowMs + TapDelayMs;
                }
            }
            else if (held >= InputRepeatState.InitialRepeatDelayMilliseconds && nowMs - _lastMove >= StepIntervalMs)
            {
                IsPreviewing = true;
                _commitAt = null;
                _lastMove = nowMs;
                Move(direction * (held < 1600 ? FineSeconds : held < 3500 ? 5 : 10), durationTicks);
            }
        }
    }

    // Transport skip buttons and shoulder shortcuts have no release gesture.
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
        _heldDirection = 0;
        IsPreviewing = false;
    }

    // Keep the latest preview editable while the previous native seek drains.
    public SeekPreviewDecision TakeDue(long nowMs, bool busy)
    {
        if (busy || !HasDeadline || nowMs < _commitAt) return default;
        Cancel();
        return new(SeekPreviewDecisionKind.Commit, TargetTicks);
    }

    private void Move(int seconds, long durationTicks)
    {
        var limit = durationTicks > 0 ? durationTicks : long.MaxValue;
        TargetTicks = Math.Clamp(TargetTicks + TimeSpan.FromSeconds(seconds).Ticks, 0, limit);
    }
}
