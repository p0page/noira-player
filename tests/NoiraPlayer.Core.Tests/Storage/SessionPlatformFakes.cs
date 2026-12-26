using System;
using System.Collections.Generic;
using System.Linq;
using NoiraPlayer.Core.Emby;

// Only linked into the portable test assembly. Exercise the actual storage
// adapter, including which credential identities it reads and deletes.
namespace Windows.Storage
{
    public sealed class ApplicationData
    {
        public static ApplicationData Current => new();
        public Folder LocalFolder => new();
        public sealed class Folder { public string Path => "."; }
        public ApplicationDataContainer LocalSettings => throw new NotSupportedException();
    }

    public sealed class ApplicationDataContainer
    {
        public Dictionary<string, object> Values { get; } = new();
    }

    public sealed class ApplicationDataCompositeValue : Dictionary<string, object> { }
}

namespace Windows.Security.Credentials
{
    public sealed record PasswordCredential(string Resource, string UserName, string Password)
    {
        public void RetrievePassword() { }
    }

    public sealed class PasswordVault
    {
        public bool RejectRemoval, RejectAdd;
        public List<PasswordCredential> Items { get; } = [];
        public void Add(PasswordCredential credential)
        {
            if (RejectAdd) throw new InvalidOperationException();
            Items.Add(credential);
        }
        public void Remove(PasswordCredential credential)
        {
            if (RejectRemoval) throw new InvalidOperationException();
            Items.Remove(credential);
        }
        public PasswordCredential Retrieve(string resource, string user) =>
            Items.SingleOrDefault(c => c.Resource == resource && c.UserName == user)
            ?? throw new global::System.Runtime.InteropServices.COMException("missing", unchecked((int)0x80070490));
        public PasswordCredential[] FindAllByResource(string resource) =>
            Items.Where(c => c.Resource == resource).ToArray();
        public PasswordCredential[] RetrieveAll() => Items.ToArray();
    }
}

namespace NoiraPlayer.App.Services
{
    internal static class HarnessSession
    {
        public static bool Active => false;
        public static bool Remote => false;
        public static bool Discover => false;
        public static EmbySession? Session => null;
        public static void Mark(string _) => throw new NotSupportedException();
    }

    internal static class AppLanguage
    {
        public static string Current => "en-US";
        public static string Text(string chinese, string english) => english;
        public static void Set(string _) => throw new NotSupportedException();
    }
}

namespace Windows.System.Profile
{
    internal static class AnalyticsInfo
    {
        public static VersionInfo VersionInfo => new();
    }
    internal sealed class VersionInfo { public string DeviceFamily => "Windows.Desktop"; }
}

namespace Windows.ApplicationModel
{
    internal sealed class Package
    {
        internal static Package Current => new();
        internal Package Id => this;
        internal Version Version => new(0, 1, 0);
    }
}

namespace NoiraPlayer.App.Storage
{
    internal sealed class ApplicationDataDeviceIdProvider
    {
        internal string GetOrCreate() => "fixture";
    }
}
