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
    }

    [Fact]
    public void Desktop_Caps_Chrome_And_Preserves_Narrow_Controls()
    {
        Assert.Equal(850, PlaybackOverlayLayout.Measure(3840, 2160, false).StripWidth);
        Assert.True(PlaybackOverlayLayout.Measure(480, 700, false).Narrow);
        Assert.True(PlaybackOverlayLayout.Measure(720, 440, false).Compact);
    }
}
