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

    public const double SubtitleGap = 12;

    public (double Height, double Viewport) FitDrawer(double height, double fittedHeight,
        double bottom, bool subtitles, double viewportWidth, double maxViewport)
    {
        var limit = Math.Min(height * .8, fittedHeight);
        // DxDeviceResources::SetSubtitleBottomInset reserves the top 35% for
        // text. Respect its cap, including the visible margin and gap.
        var available = Math.Max(0, height * .65 - bottom - SubtitleGap);
        if (!subtitles || available >= limit) return (limit, maxViewport);

        // Keep the standard form through the last (information) row
        // together, including the glow gutter.
        // Longer menus use the existing scroll host within the Viewbox.
        const double formHeight = 520;
        var viewport = available * viewportWidth / Math.Max(1, DrawerWidth);
        return (available, Math.Min(maxViewport, Math.Max(formHeight, viewport)));
    }

    public static double DrawerOffset(double offset, double limit, double viewport,
        double top, double bottom, double contextBottom)
    {
        if (viewport <= 0 || bottom <= top) return offset;
        // Reveal as much of the expanded information as fits below the focused row.
        bottom = Math.Max(bottom, Math.Min(contextBottom, top + viewport));
        var delta = top < 0 || bottom - top > viewport ? top : Math.Max(0, bottom - viewport);
        return Math.Clamp(offset + delta, 0, limit);
    }

    // When the information extends past the fold, page through it before moving
    // back to the previous control. A null result leaves normal navigation in charge.
    public static double? PageDrawerContext(double offset, double limit, double viewport,
        double top, double contextBottom, PlaybackMoreDrawerFocusDirection direction)
    {
        if (viewport <= 0 || contextBottom - top <= viewport) return null;
        var step = viewport * .8; // Keep some text in common between pages.
        if (direction == PlaybackMoreDrawerFocusDirection.Down)
            return Math.Clamp(offset + Math.Clamp(contextBottom - viewport, 0, step), 0, limit);
        if (top >= -.5) return null;
        return Math.Clamp(offset + Math.Max(top, -step), 0, limit);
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
