using System;

namespace NoiraPlayer.Core.Playback;

// XAML reports effective pixels. The video surface and output mode do not
// determine how much of the viewport the transport is allowed to cover.
public readonly record struct PlaybackOverlayLayout(
    double StripWidth, double CanvasWidth, double BottomInset, double DrawerWidth,
    bool Compact, bool Narrow)
{
    // Header, timeline and buttons are one fitted Viewbox. Reserve space for
    // the launch form when present; drawer rows instead reveal inside a scroll host.
    public double FittedHeight(double height, double launchHeight) =>
        Math.Max(0, height - BottomInset - Math.Max(height * .05, launchHeight));

    public static double DrawerOffset(double offset, double limit, double viewport,
        double top, double bottom, double contextBottom)
    {
        if (viewport <= 0 || bottom <= top) return offset;
        if (contextBottom - top <= viewport) bottom = Math.Max(bottom, contextBottom);
        var delta = top < 0 || bottom - top > viewport ? top : Math.Max(0, bottom - viewport);
        return Math.Clamp(offset + delta, 0, limit);
    }

    public static PlaybackOverlayLayout Measure(double width, double height, bool xbox)
    {
        if (xbox)
        {
            var scale = Math.Min(width / 1920, height / 1080);
            return new(1224 * scale, 1224, 69 * scale, 660 * scale, false, false);
        }

        var narrow = width < 540;
        var compact = width < 800 || height < 480;
        return new(Math.Clamp(width * .72, 520, 850), narrow ? 660 : compact ? 920 : 1224,
            compact ? 10 : 36, 430, compact, narrow);
    }
}
