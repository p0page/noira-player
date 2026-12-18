using System;

namespace NoiraPlayer.Core.Playback
{
    public enum PlaybackOverlayPlacement
    {
        DefaultBottom,
        SubtitleSafeTop,
        SubtitleSafeDrawer
    }

    public static class PlaybackOverlayPlacementPolicy
    {
        public static PlaybackOverlayPlacement Resolve(
            bool hasPlaybackContext,
            bool subtitleSelected,
            bool moreVisible)
        {
            if (!hasPlaybackContext || !subtitleSelected)
            {
                return PlaybackOverlayPlacement.DefaultBottom;
            }

            return moreVisible
                ? PlaybackOverlayPlacement.SubtitleSafeDrawer
                : PlaybackOverlayPlacement.SubtitleSafeTop;
        }

        public static double ResolveDrawerMaxHeight(
            PlaybackOverlayPlacement placement,
            double configuredMaxHeight,
            double viewportHeight,
            double topInset,
            double safeRegionBottomFraction)
        {
            if (placement != PlaybackOverlayPlacement.SubtitleSafeDrawer ||
                viewportHeight <= 0)
            {
                return configuredMaxHeight;
            }

            var clampedFraction = Math.Min(1, Math.Max(0, safeRegionBottomFraction));
            var safeBottom = viewportHeight * clampedFraction;
            var availableHeight = Math.Max(0, safeBottom - Math.Max(0, topInset));
            return Math.Min(Math.Max(0, configuredMaxHeight), availableHeight);
        }
    }
}
