using NoiraPlayer.Core.Playback;
using Xunit;

namespace NoiraPlayer.Core.Tests.Playback;

public sealed class PlaybackOverlayPlacementPolicyTests
{
    [Theory]
    [InlineData(false, false, false, PlaybackOverlayPlacement.DefaultBottom)]
    [InlineData(true, false, true, PlaybackOverlayPlacement.DefaultBottom)]
    [InlineData(true, true, false, PlaybackOverlayPlacement.SubtitleSafeTop)]
    [InlineData(true, true, true, PlaybackOverlayPlacement.SubtitleSafeDrawer)]
    public void Resolve_Uses_Subtitle_Safe_Chrome_Only_For_Active_Subtitles(
        bool hasPlaybackContext,
        bool subtitleSelected,
        bool moreVisible,
        PlaybackOverlayPlacement expected)
    {
        var placement = PlaybackOverlayPlacementPolicy.Resolve(
            hasPlaybackContext,
            subtitleSelected,
            moreVisible);

        Assert.Equal(expected, placement);
    }

    [Theory]
    [InlineData(540)]
    [InlineData(720)]
    [InlineData(1080)]
    public void Subtitle_Drawer_Stays_Above_The_Text_Subtitle_Region(double viewportHeight)
    {
        const double topInset = 44;
        const double safeRegionBottomFraction = 0.54;
        var maxHeight = PlaybackOverlayPlacementPolicy.ResolveDrawerMaxHeight(
            PlaybackOverlayPlacement.SubtitleSafeDrawer,
            configuredMaxHeight: 620,
            viewportHeight,
            topInset,
            safeRegionBottomFraction);

        Assert.True(
            topInset + maxHeight <= viewportHeight * safeRegionBottomFraction + 0.001);
    }

    [Fact]
    public void Default_Drawer_Keeps_Its_Configured_Maximum()
    {
        var maxHeight = PlaybackOverlayPlacementPolicy.ResolveDrawerMaxHeight(
            PlaybackOverlayPlacement.DefaultBottom,
            configuredMaxHeight: 620,
            viewportHeight: 540,
            topInset: 44,
            safeRegionBottomFraction: 0.54);

        Assert.Equal(620, maxHeight);
    }
}
