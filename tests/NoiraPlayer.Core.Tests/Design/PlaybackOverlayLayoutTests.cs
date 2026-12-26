using NoiraPlayer.Core.Playback;
using Xunit;

namespace NoiraPlayer.Core.Tests.Design;

public sealed class PlaybackOverlayLayoutTests
{
    [Theory]
    [InlineData(960, 540)]
    [InlineData(1280, 720)]
    [InlineData(1920, 1080)]
    [InlineData(3840, 2160)]
    public void Xbox_Uses_The_Same_Visible_Fraction_At_Every_Scale(int width, int height)
    {
        var layout = PlaybackOverlayLayout.Measure(width, height, true);
        Assert.Equal(.6375, layout.StripWidth / width, 4);
        Assert.InRange(layout.BottomInset / height, .05, .07);
        Assert.InRange(layout.DrawerWidth / width, .34, .35);
        Assert.False(layout.Compact);
        Assert.Equal(1224, layout.CanvasWidth);
        Assert.Equal(height * .95, layout.FittedHeight(height, 0) + layout.BottomInset, 4);
        Assert.Equal(height - 150, layout.FittedHeight(height, 150) + layout.BottomInset, 4);
    }

    [Fact]
    public void Drawer_Reveals_Entire_Row_And_Optional_Context_Without_Overscrolling()
    {
        Assert.Equal(90, PlaybackOverlayLayout.DrawerOffset(140, 300, 400, -50, 68, 68));
        Assert.Equal(120, PlaybackOverlayLayout.DrawerOffset(0, 300, 400, 300, 418, 520));
        Assert.Equal(18, PlaybackOverlayLayout.DrawerOffset(0, 300, 400, 300, 418, 900));
        Assert.Equal(300, PlaybackOverlayLayout.DrawerOffset(290, 300, 400, 300, 418, 900));
        Assert.Equal(120, PlaybackOverlayLayout.DrawerOffset(120, 300, 400, 180, 298, 400));
        // The row is already visible at y=0, but the focus layer extends above it.
        Assert.Equal(108, PlaybackOverlayLayout.DrawerOffset(140, 300, 620, -32, 106, 106));
    }

    [Fact]
    public void Desktop_Caps_Chrome_And_Preserves_Narrow_Controls()
    {
        Assert.Equal(850, PlaybackOverlayLayout.Measure(3840, 2160, false).StripWidth);
        Assert.Equal(430, PlaybackOverlayLayout.Measure(3840, 2160, false).DrawerWidth);
        Assert.True(PlaybackOverlayLayout.Measure(480, 700, false).Narrow);
        Assert.True(PlaybackOverlayLayout.Measure(720, 440, false).Compact);
    }
}
