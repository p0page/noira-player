using System;
using Target = NoiraPlayer.Core.Playback.PlaybackTransportFocusTarget;

namespace NoiraPlayer.Core.Playback
{
    public enum PlaybackTransportFocusTarget
    {
        Pause,
        Resume,
        SeekBack,
        SeekForward,
        More,
        Stop,
        Source,
        Audio,
        Subtitles,
        Timeline,
        Route,
        Retry
    }

    public enum PlaybackTransportFocusDirection
    {
        Left,
        Right
    }

    // Query the same visible and enabled controls for entry, traversal and restoration.
    // The route shortcut moves Audio to the trailing group on multi-route accounts.
    public readonly struct PlaybackTransportFocusPolicy(PlaybackState state, Func<Target, bool> enabled)
    {
        private ReadOnlySpan<Target> Actions => enabled(Target.Route)
            ? [Target.Route, Target.Source, Target.SeekBack, Target.Retry, Target.Pause,
                Target.Resume, Target.SeekForward, Target.Audio, Target.Subtitles, Target.More]
            : [Target.Source, Target.Audio, Target.SeekBack, Target.Retry, Target.Pause,
                Target.Resume, Target.SeekForward, Target.Subtitles, Target.More];

        public Target GetDefaultTarget()
        {
            if (state == PlaybackState.Opening && enabled(Target.Stop) &&
                !enabled(Target.Retry) && !enabled(Target.Source) && !enabled(Target.Audio) && !enabled(Target.Subtitles))
                return Target.Stop;
            return DefaultAction() ?? (enabled(Target.Stop) ? Target.Stop : Target.Timeline);
        }

        private Target? DefaultAction()
        {
            if (enabled(Target.Retry)) return Target.Retry;
            if (state == PlaybackState.Opening)
            {
                if (enabled(Target.Source)) return Target.Source;
                if (enabled(Target.Subtitles)) return Target.Subtitles;
                if (enabled(Target.Audio)) return Target.Audio;
            }
            var preferred = state == PlaybackState.Paused ? Target.Resume : Target.Pause;
            if (enabled(preferred)) return preferred;
            foreach (var action in Actions)
                if (enabled(action)) return action;
            return null;
        }

        public Target Move(Target current, PlaybackTransportFocusDirection direction)
        {
            if (!enabled(current)) return GetDefaultTarget();
            if (current is Target.Stop or Target.Timeline) return current;
            var row = Actions;
            var delta = direction == PlaybackTransportFocusDirection.Right ? 1 : -1;
            var index = row.IndexOf(current);
            if (index < 0) return GetDefaultTarget();
            for (var i = index + delta; i >= 0 && i < row.Length; i += delta)
                if (enabled(row[i])) return row[i];
            return current;
        }

        internal Target VerticalTarget(Target? current, Target? lastAction, bool up)
        {
            if (current is not { } from || !enabled(from)) return GetDefaultTarget();
            if (up)
            {
                if (from == Target.Stop) return from;
                if (from != Target.Timeline && enabled(Target.Timeline)) return Target.Timeline;
                return enabled(Target.Stop) ? Target.Stop : from;
            }

            if (from == Target.Stop && enabled(Target.Timeline)) return Target.Timeline;
            if (from is not (Target.Stop or Target.Timeline)) return from;
            return lastAction is { } last && enabled(last) ? last : DefaultAction() ?? from;
        }
    }
}
