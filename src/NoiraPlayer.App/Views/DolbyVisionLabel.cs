#if NOIRA_ENABLE_DV5
using NoiraPlayer.App.Services;
using NoiraPlayer.Core.Playback;

namespace NoiraPlayer.App.Views;

internal static class DolbyVisionLabel
{
    internal static bool IsProfile5(HdrPlaybackProfile profile) =>
        profile.Kind == HdrPlaybackKind.DolbyVisionUnsupported &&
        profile.DolbyVisionProfile == 5 && profile.DolbyVisionCompatibilityId is null or 0;

    internal static string Requirement => AppLanguage.Text(
        "杜比视界 Profile 5 · 需要系统扩展", "Dolby Vision Profile 5 · System extension required");
}
#endif
