using System;

namespace NoiraPlayer.Core.Input;

public static class InputPaneLayout
{
    // Both the placeholder and the text viewport bind to Control.Padding.
    // Leave the bottom unconstrained for caret and IME composition rounding.
    public static double CenteredTextInset(double fieldHeight, double measuredLineHeight) =>
        measuredLineHeight > 0 ? Math.Max(0, (fieldHeight - measuredLineHeight) / 2) : 0;

    // Measurements are in client DIPs. Null leaves focus avoidance to Windows.
    public static double? GetLift(
        double viewHeight, double fieldTop, double fieldHeight, double keyboardTop)
    {
        if (fieldHeight <= 0 || viewHeight <= 0 || keyboardTop <= 0) return null;
        var gap = fieldHeight * .35;
        var lift = Math.Max(0, fieldTop + fieldHeight + gap - keyboardTop);
        if (lift == 0) return 0;

        // Preserve the label and TV safe area whenever possible. A very tall
        // keyboard can leave space for just the field, with no extra padding.
        var safeTop = viewHeight * .05;
        var maximum = fieldTop - safeTop;
        if (keyboardTop < safeTop + fieldHeight || maximum < 0) return null;
        return Math.Min(lift, maximum);
    }
}
