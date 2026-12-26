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
        public sealed class Folder { public string Path => AppContext.BaseDirectory; }
        public Folder LocalFolder => new();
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
        public static void Mark(string stage) { }
        public static bool TestRoute => Session != null;
        public static bool RequiresLogin => false;
        public static bool Active => Session != null;
        public static bool Remote => false;
        public static bool Discover => false;
        public static EmbySession? Session { get; set; }
    }
}
