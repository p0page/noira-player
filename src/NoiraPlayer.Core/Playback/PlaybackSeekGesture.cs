using System;
using NoiraPlayer.Core.Input;

namespace NoiraPlayer.Core.Playback;

// A tap commits on release. Once held, only explicit confirmation seeks.
// Rate-limit repeats by elapsed time so a keyboard and a D-pad scrub alike.
public sealed class PlaybackSeekGesture
{
    public const int TapSeconds = 10;
    private const int FineSeconds = 2;
    private const long StepIntervalMs = 230;
    private const long RepeatGapMs = 4 * InputRepeatState.RepeatIntervalMilliseconds;
    private int _heldDirection;
    private long _pressedAt;
    private long _lastInputAt;
    private long _lastMove;

    public bool IsPreviewing { get; private set; }
    public long TargetTicks { get; private set; }

    public SeekPreviewDecision Handle(int direction, InputPhase phase, long nowMs,
        long positionTicks, long durationTicks, bool previewOnly = false)
    {
        // A stalled input stream can resume without a release/press pair.
        // Measure incoming repeats, including those filtered by the step limiter.
        if (phase != InputPhase.Pressed && direction != _heldDirection) return default;
        var resumed = phase == InputPhase.Repeated && nowMs - _lastInputAt >= RepeatGapMs;
        _lastInputAt = nowMs;
        if (phase == InputPhase.Pressed || resumed)
        {
            _heldDirection = direction;
            _pressedAt = nowMs;
            _lastMove = nowMs;
            if (!IsPreviewing) TargetTicks = positionTicks;
            IsPreviewing |= previewOnly || resumed;
            if (IsPreviewing) Move(direction * FineSeconds, durationTicks);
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
                        return default;
                    }
                    Move(direction * TapSeconds, durationTicks);
                    return new(SeekPreviewDecisionKind.Commit, TargetTicks);
                }
            }
            else if (held >= InputRepeatState.InitialRepeatDelayMilliseconds && nowMs - _lastMove >= StepIntervalMs)
            {
                IsPreviewing = true;
                _lastMove = nowMs;
                Move(direction * (held < 1600 ? FineSeconds : held < 3500 ? 5 : 10), durationTicks);
            }
        }
        return default;
    }

    public SeekPreviewDecision Finish(bool confirm)
    {
        var commit = IsPreviewing && confirm;
        _heldDirection = 0;
        IsPreviewing = false;
        return new(commit ? SeekPreviewDecisionKind.Commit : SeekPreviewDecisionKind.Cancel, TargetTicks);
    }

    private void Move(int seconds, long durationTicks)
    {
        var limit = durationTicks > 0 ? durationTicks : long.MaxValue;
        TargetTicks = Math.Clamp(TargetTicks + TimeSpan.FromSeconds(seconds).Ticks, 0, limit);
    }
}
