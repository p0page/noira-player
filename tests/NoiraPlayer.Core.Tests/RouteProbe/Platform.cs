using System;

// Only the platform is simulated. Authentication, policy and storage run the app sources.
namespace Windows.System.Profile
{
    internal static class AnalyticsInfo
    {
        public static AnalyticsInfoStub VersionInfo => new();
        public sealed class AnalyticsInfoStub { public string DeviceFamily => "Windows.Desktop"; }
    }
}

namespace Windows.ApplicationModel
{
    internal sealed class Package
    {
        public static Package Current => new();
        public Package Id => this;
        public Version Version => new(0, 1, 0);
    }
}

namespace NoiraPlayer.App.Storage
{
    internal sealed class ApplicationDataDeviceIdProvider
    {
        private static readonly string Id = "noira-route-probe-" + Guid.NewGuid().ToString("N");
        public string GetOrCreate() => Id;
    }
}

namespace NoiraPlayer.App.Services
{
    internal static class AppLanguage
    {
        public static string Current => "en-US";
        public static void Set(string language) { }
        public static string Text(string cn, string en) => en;
    }
}
