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
    public void Drawer_Preserves_Its_Original_Limits_Without_Subtitles()
    {
        var layout = PlaybackOverlayLayout.Measure(1280, 720, false);
        Assert.Equal((576d, 620d), layout.FitDrawer(720, 648, 36, false, 480, 620));
        Assert.Equal((312d, 620d), layout.FitDrawer(720, 312, 36, true, 480, 620));
    }

    [Theory]
    [InlineData(960, 540, true)]
    [InlineData(1920, 1080, true)]
    [InlineData(3840, 2160, true)]
    [InlineData(1258, 660, false)]
    [InlineData(838, 440, false)]
    [InlineData(1265, 680, false)]
    public void Drawer_Reserves_Subtitle_Space_And_Scrolls_Long_Forms(int width, int height, bool xbox)
    {
        var layout = PlaybackOverlayLayout.Measure(width, height, xbox);
        var bottom = layout.Compact ? 8 : layout.BottomInset;
        var drawer = layout.FitDrawer(height, layout.FittedHeight(height, 0), bottom, true, 480, 620);
        Assert.Equal(height * .65, drawer.Height + bottom + PlaybackOverlayLayout.SubtitleGap, 4);
        Assert.InRange(drawer.Viewport, 520, 620);
        Assert.True(drawer.Viewport < 620);
    }

    [Fact]
    public void Drawer_Reveals_Entire_Row_And_Optional_Context_Without_Overscrolling()
    {
        Assert.Equal(90, PlaybackOverlayLayout.DrawerOffset(140, 300, 400, -50, 68, 68));
        Assert.Equal(120, PlaybackOverlayLayout.DrawerOffset(0, 300, 400, 300, 418, 520));
        Assert.Equal(300, PlaybackOverlayLayout.DrawerOffset(0, 600, 400, 300, 418, 900));
        Assert.Equal(300, PlaybackOverlayLayout.DrawerOffset(290, 300, 400, 300, 418, 900));
        Assert.Equal(120, PlaybackOverlayLayout.DrawerOffset(120, 300, 400, 180, 298, 400));
        // The row is already visible at y=0, but the focus layer extends above it.
        Assert.Equal(108, PlaybackOverlayLayout.DrawerOffset(140, 300, 620, -32, 106, 106));
    }

    [Fact]
    public void Expanded_Info_Pages_Only_When_It_Exceeds_The_Scrollable_Body()
    {
        const PlaybackMoreDrawerFocusDirection down = PlaybackMoreDrawerFocusDirection.Down;
        const PlaybackMoreDrawerFocusDirection up = PlaybackMoreDrawerFocusDirection.Up;
        // A 520-unit drawer with a fixed 68-unit header and 17 lines of information.
        const double height = 452;
        Assert.Null(PlaybackOverlayLayout.PageDrawerContext(260, 307, height, 0, height, down));
        Assert.Equal(260, PlaybackOverlayLayout.DrawerOffset(0, 307, height, 260, 378, 727));
        Assert.Equal(275d, PlaybackOverlayLayout.PageDrawerContext(260, 307, height, 0, 467, down));
        Assert.Equal(275d, PlaybackOverlayLayout.PageDrawerContext(275, 307, height, -15, 452, down));
        Assert.Equal(260d, PlaybackOverlayLayout.PageDrawerContext(275, 307, height, -15, 452, up));
        Assert.Null(PlaybackOverlayLayout.PageDrawerContext(260, 307, height, 0, 467, up));
    }

    [Fact]
    public void Multi_Page_Info_Keeps_Overlapping_Lines_And_Stays_Within_The_Viewport_Limits()
    {
        const PlaybackMoreDrawerFocusDirection down = PlaybackMoreDrawerFocusDirection.Down;
        const PlaybackMoreDrawerFocusDirection up = PlaybackMoreDrawerFocusDirection.Up;
        Assert.Equal(520d, PlaybackOverlayLayout.PageDrawerContext(200, 900, 400, 0, 1100, down));
        Assert.Equal(200d, PlaybackOverlayLayout.PageDrawerContext(520, 900, 400, -320, 780, up));
        Assert.Equal(900d, PlaybackOverlayLayout.PageDrawerContext(880, 900, 400, -680, 421, down));
        Assert.Null(PlaybackOverlayLayout.PageDrawerContext(0, 0, 0, 0, 1100, down));
    }

    [Theory]
    [InlineData(54, 42)]   // audio or subtitle
    [InlineData(64, 52)]   // wrapped source
    [InlineData(74, 62)]   // route with its address
    [InlineData(132, 120)] // long source name
    public void Drawer_Scrolls_Only_The_Clipped_Part_Of_Each_Choice_And_Its_Glow(
        double buttonHeight, double expectedScroll)
    {
        const double viewport = 620, buttonTop = 576, bleed = 32;
        var top = buttonTop - bleed;
        var bottom = buttonTop + buttonHeight + bleed;
        var offset = PlaybackOverlayLayout.DrawerOffset(0, 300, viewport, top, bottom, bottom);
        Assert.Equal(expectedScroll, offset);
        // Image loading or highlighting the same row must not add a second jump.
        Assert.Equal(offset, PlaybackOverlayLayout.DrawerOffset(offset, 300, viewport,
            top - offset, bottom - offset, bottom - offset));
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
