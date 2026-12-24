using System;
using System.Collections.Generic;
using System.Linq;

namespace NoiraPlayer.Core.Playback
{
    public enum PlaybackMoreDrawerFocusTarget
    {
        Source,
        Audio,
        Subtitles,
        SubtitleEncoding,
        Info
    }

    public enum PlaybackMoreDrawerFocusDirection
    {
        Up,
        Down
    }

    public static class PlaybackMoreDrawerFocusPolicy
    {
        public static (PlaybackMoreDrawerFocusTarget Target, bool Activate) Entry(
            PlaybackTransportFocusTarget? origin, bool sourceEnabled, bool audioEnabled, bool subtitlesEnabled)
        {
            return origin switch
            {
                PlaybackTransportFocusTarget.Source when sourceEnabled => (PlaybackMoreDrawerFocusTarget.Source, true),
                PlaybackTransportFocusTarget.Audio when audioEnabled => (PlaybackMoreDrawerFocusTarget.Audio, true),
                PlaybackTransportFocusTarget.Subtitles when subtitlesEnabled => (PlaybackMoreDrawerFocusTarget.Subtitles, true),
                _ => (GetDefaultTarget(sourceEnabled, audioEnabled, subtitlesEnabled), false)
            };
        }

        public static PlaybackMoreDrawerFocusTarget GetDefaultTarget(
            bool sourceEnabled,
            bool audioEnabled,
            bool subtitlesEnabled)
        {
            return GetEnabledTargets(sourceEnabled, audioEnabled, subtitlesEnabled)[0];
        }

        public static PlaybackMoreDrawerFocusTarget Move(
            PlaybackMoreDrawerFocusTarget current,
            PlaybackMoreDrawerFocusDirection direction,
            bool sourceEnabled,
            bool audioEnabled,
            bool subtitlesEnabled,
            bool encodingEnabled = false)
        {
            var targets = GetEnabledTargets(sourceEnabled, audioEnabled, subtitlesEnabled, encodingEnabled);
            var currentIndex = targets.IndexOf(current);
            if (currentIndex < 0)
            {
                return targets[0];
            }

            var delta = direction == PlaybackMoreDrawerFocusDirection.Down ? 1 : -1;
            var nextIndex = Math.Max(0, Math.Min(targets.Count - 1, currentIndex + delta));
            return targets[nextIndex];
        }

        private static List<PlaybackMoreDrawerFocusTarget> GetEnabledTargets(
            bool sourceEnabled,
            bool audioEnabled,
            bool subtitlesEnabled,
            bool encodingEnabled = false)
        {
            var targets = new[]
                {
                    sourceEnabled ? PlaybackMoreDrawerFocusTarget.Source : (PlaybackMoreDrawerFocusTarget?)null,
                    audioEnabled ? PlaybackMoreDrawerFocusTarget.Audio : (PlaybackMoreDrawerFocusTarget?)null,
                    subtitlesEnabled ? PlaybackMoreDrawerFocusTarget.Subtitles : (PlaybackMoreDrawerFocusTarget?)null,
                    subtitlesEnabled && encodingEnabled ? PlaybackMoreDrawerFocusTarget.SubtitleEncoding : (PlaybackMoreDrawerFocusTarget?)null,
                    PlaybackMoreDrawerFocusTarget.Info
                }
                .Where(target => target.HasValue)
                .Select(target => target!.Value)
                .ToList();

            return targets;
        }
    }
}
