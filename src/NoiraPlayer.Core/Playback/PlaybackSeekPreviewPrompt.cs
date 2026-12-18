using System;

namespace NoiraPlayer.Core.Playback
{
    public static class PlaybackSeekPreviewPrompt
    {
        public static string Format(TimeSpan position)
        {
            var clamped = position < TimeSpan.Zero ? TimeSpan.Zero : position;
            return string.Format(
                "跳转至 {0:D2}:{1:D2}:{2:D2}    A / Enter 确认    B / Esc 取消",
                (int)clamped.TotalHours,
                clamped.Minutes,
                clamped.Seconds);
        }
    }
}
