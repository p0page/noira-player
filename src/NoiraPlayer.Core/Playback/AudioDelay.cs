using System;

namespace NoiraPlayer.Core.Playback;

// Milliseconds. Positive values mean sound later. The pair is selected by
// the active video output, never by the container tag or source bitrate.
public readonly record struct AudioDelay(int SdrMs, int HdrMs)
{
    public const int Limit = 250;
    public const int Step = 5;
    public static bool Valid(int ms) => ms is >= -Limit and <= Limit && ms % Step == 0;
    public static int Adjust(int current, int steps) =>
        (int)Math.Clamp(current + (long)steps * Step, -Limit, Limit);
    public int For(bool hdr) => hdr ? HdrMs : SdrMs;
    public AudioDelay Set(bool hdr, int ms) => hdr ? this with { HdrMs = ms } : this with { SdrMs = ms };
}

// Null inherits. An explicit zero is a real override. A preview has no
// persistence side effects and is discarded on cancellation or source change.
public readonly record struct AudioDelaySelection(AudioDelay Defaults, int? SourceMs)
{
    public AudioDelay Effective => SourceMs is int ms ? new(ms, ms) : Defaults;
}
