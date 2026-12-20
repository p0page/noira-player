using System;
using Windows.System.UserProfile;
using Windows.Storage;

namespace NoiraPlayer.App.Services;

internal static class AppLanguage
{
    public static string Current { get; private set; } = Resolve();

    private static string Resolve()
    {
        var saved = ApplicationData.Current.LocalSettings.Values["Noira.Language"] as string;
        if (saved is "zh-CN" or "en-US") return saved;
        var languages = GlobalizationPreferences.Languages;
        return languages.Count > 0 && languages[0].StartsWith("zh", StringComparison.OrdinalIgnoreCase)
            ? "zh-CN" : "en-US";
    }

    public static void Set(string value)
    {
        if (value is not ("zh-CN" or "en-US")) throw new ArgumentException(nameof(value));
        ApplicationData.Current.LocalSettings.Values["Noira.Language"] = value;
        Current = value;
    }

    public static string Text(string zh, string en) => Current == "zh-CN" ? zh : en;
}
