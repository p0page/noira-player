using System;
using System.Collections.Generic;
using System.Linq;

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

    public static class PlaybackTransportFocusPolicy
    {
        public static PlaybackTransportFocusTarget GetDefaultTarget(
            PlaybackState state,
            bool pauseEnabled,
            bool resumeEnabled,
            bool seekBackEnabled,
            bool seekForwardEnabled,
            bool moreEnabled,
            bool stopEnabled,
            bool sourceEnabled = false,
            bool audioEnabled = false,
            bool subtitlesEnabled = false,
            bool routeEnabled = false,
            bool retryEnabled = false)
        {
            var targets = GetEnabledTargets(
                pauseEnabled,
                resumeEnabled,
                seekBackEnabled,
                seekForwardEnabled,
                moreEnabled,
                stopEnabled,
                sourceEnabled,
                audioEnabled,
                subtitlesEnabled,
                routeEnabled,
                retryEnabled);

            if (retryEnabled && state == PlaybackState.Failed) return PlaybackTransportFocusTarget.Retry;
            if (state == PlaybackState.Opening)
            {
                if (sourceEnabled) return PlaybackTransportFocusTarget.Source;
                if (subtitlesEnabled) return PlaybackTransportFocusTarget.Subtitles;
                if (audioEnabled) return PlaybackTransportFocusTarget.Audio;
            }
            var preferred = state == PlaybackState.Paused
                ? PlaybackTransportFocusTarget.Resume
                : PlaybackTransportFocusTarget.Pause;
            return targets.Contains(preferred) ? preferred : targets[0];
        }

        public static PlaybackTransportFocusTarget Move(
            PlaybackTransportFocusTarget current,
            PlaybackTransportFocusDirection direction,
            bool pauseEnabled,
            bool resumeEnabled,
            bool seekBackEnabled,
            bool seekForwardEnabled,
            bool moreEnabled,
            bool stopEnabled,
            bool sourceEnabled = false,
            bool audioEnabled = false,
            bool subtitlesEnabled = false,
            bool routeEnabled = false,
            bool retryEnabled = false)
        {
            var targets = GetEnabledTargets(
                pauseEnabled,
                resumeEnabled,
                seekBackEnabled,
                seekForwardEnabled,
                moreEnabled,
                stopEnabled,
                sourceEnabled,
                audioEnabled,
                subtitlesEnabled,
                routeEnabled,
                retryEnabled);
            if (current == PlaybackTransportFocusTarget.Timeline) return current;
            var currentIndex = targets.IndexOf(current);
            if (currentIndex < 0)
            {
                return targets[0];
            }

            var delta = direction == PlaybackTransportFocusDirection.Right ? 1 : -1;
            var nextIndex = Math.Max(0, Math.Min(targets.Count - 1, currentIndex + delta));
            return targets[nextIndex];
        }

        private static List<PlaybackTransportFocusTarget> GetEnabledTargets(
            bool pauseEnabled,
            bool resumeEnabled,
            bool seekBackEnabled,
            bool seekForwardEnabled,
            bool moreEnabled,
            bool stopEnabled,
            bool sourceEnabled = false,
            bool audioEnabled = false,
            bool subtitlesEnabled = false,
            bool routeEnabled = false,
            bool retryEnabled = false)
        {
            return new[]
                {
                    stopEnabled ? PlaybackTransportFocusTarget.Stop : (PlaybackTransportFocusTarget?)null,
                    retryEnabled ? PlaybackTransportFocusTarget.Retry : (PlaybackTransportFocusTarget?)null,
                    routeEnabled ? PlaybackTransportFocusTarget.Route : (PlaybackTransportFocusTarget?)null,
                    sourceEnabled ? PlaybackTransportFocusTarget.Source : (PlaybackTransportFocusTarget?)null,
                    !routeEnabled && audioEnabled ? PlaybackTransportFocusTarget.Audio : (PlaybackTransportFocusTarget?)null,
                    seekBackEnabled ? PlaybackTransportFocusTarget.SeekBack : (PlaybackTransportFocusTarget?)null,
                    pauseEnabled ? PlaybackTransportFocusTarget.Pause : (PlaybackTransportFocusTarget?)null,
                    resumeEnabled ? PlaybackTransportFocusTarget.Resume : (PlaybackTransportFocusTarget?)null,
                    seekForwardEnabled ? PlaybackTransportFocusTarget.SeekForward : (PlaybackTransportFocusTarget?)null,
                    routeEnabled && audioEnabled ? PlaybackTransportFocusTarget.Audio : (PlaybackTransportFocusTarget?)null,
                    subtitlesEnabled ? PlaybackTransportFocusTarget.Subtitles : (PlaybackTransportFocusTarget?)null,
                    moreEnabled ? PlaybackTransportFocusTarget.More : (PlaybackTransportFocusTarget?)null
                }
                .Where(target => target.HasValue)
                .Select(target => target!.Value)
                .DefaultIfEmpty(PlaybackTransportFocusTarget.More)
                .ToList();
        }
    }
}
