using System.Threading.Tasks;
using System;
using System.Security.Cryptography;
using System.Text;
using NoiraPlayer.Core.Emby;
using NoiraPlayer.Core.Storage;
using Windows.Security.Credentials;
using Windows.Storage;

namespace NoiraPlayer.App.Storage
{
    public sealed class ApplicationDataSessionStore : ISessionStore
    {
        private const string VaultResource = "NoiraPlayer.Session";
        private const string ServerUrlKey = "Session.ServerUrl";
        private const string UserIdKey = "Session.UserId";
        private const string UserNameKey = "Session.UserName";

        private readonly ApplicationDataContainer _settings;
        private readonly PasswordVault _vault;

        public ApplicationDataSessionStore()
            : this(ApplicationData.Current.LocalSettings, new PasswordVault())
        {
        }

        public ApplicationDataSessionStore(ApplicationDataContainer settings, PasswordVault vault)
        {
            _settings = settings;
            _vault = vault;
        }

        // A single composite publishes the endpoint, account and a unique vault
        // reference together. Never reuse the old user-ID-only credential.
        private const string CurrentKey = "Session.Current";
        private const string InstallKey = "Session.Install";
        private const string NonceKey = "Session.Login";
        private static readonly object Sync = new();

        private string? Resource(bool create)
        {
            if (!_settings.Values.TryGetValue(InstallKey, out var id) ||
                id is not string name || !Guid.TryParseExact(name, "N", out _))
            {
                if (!create) return null;
                name = Guid.NewGuid().ToString("N");
                _settings.Values[InstallKey] = name;
            }
            return VaultResource + "." + name;
        }

        private static bool Allowed(string server) =>
            Uri.TryCreate(server, UriKind.Absolute, out var uri) &&
            uri.UserInfo.Length == 0 && uri.Host.Length > 0 && uri.Query.Length == 0 &&
            uri.Fragment.Length == 0 && !server.Contains('\\') &&
#if DEBUG
            (uri.Scheme == Uri.UriSchemeHttp || uri.Scheme == Uri.UriSchemeHttps);
#else
            uri.Scheme == Uri.UriSchemeHttps;
#endif

        private static string CredentialName(string server, string user, string nonce) =>
            Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(server + "\n" + user + "\n" + nonce)));

        private string ReadToken(string resource, string name)
        {
            var credential = _vault.Retrieve(resource, name);
            credential.RetrievePassword();
            return credential.Password;
        }

        public Task<EmbySession?> LoadAsync()
        {
#if DEBUG
            if (Services.HarnessSession.Active && !Services.HarnessSession.Discover && !Services.HarnessSession.Remote)
                return Task.FromResult(Services.HarnessSession.Session);
#endif
            lock (Sync)
            {
                if (!_settings.Values.TryGetValue(CurrentKey, out var raw) ||
                    raw is not ApplicationDataCompositeValue current ||
                    !current.TryGetValue(ServerUrlKey, out var url) || url is not string server || !Allowed(server) ||
                    !current.TryGetValue(UserIdKey, out var id) || id is not string user || string.IsNullOrWhiteSpace(user) ||
                    !current.TryGetValue(NonceKey, out var login) || login is not string nonce ||
                    !Guid.TryParseExact(nonce, "N", out _) || Resource(false) is not string resource)
                    return Task.FromResult<EmbySession?>(null);

                string token;
                try { token = ReadToken(resource, CredentialName(server, user, nonce)); }
                catch (Exception error) when (error.HResult == unchecked((int)0x80070490))
                {
                    return Task.FromResult<EmbySession?>(null);
                }
                if (string.IsNullOrWhiteSpace(token)) return Task.FromResult<EmbySession?>(null);
                current.TryGetValue(UserNameKey, out var displayName);
                return Task.FromResult<EmbySession?>(new EmbySession
                {
                    ServerUrl = server, UserId = user, UserName = displayName as string ?? "", AccessToken = token
                });
            }
        }

        public Task SaveAsync(EmbySession session)
        {
#if DEBUG
            if (Services.HarnessSession.Active)
                throw new InvalidOperationException("Diagnostic session is read-only.");
#endif
            if (!Allowed(session.ServerUrl) || string.IsNullOrWhiteSpace(session.UserId) ||
                string.IsNullOrWhiteSpace(session.AccessToken))
                throw new InvalidOperationException("Invalid session.");

            lock (Sync)
            {
                var resource = Resource(true)!;
                var nonce = Guid.NewGuid().ToString("N");
                var name = CredentialName(session.ServerUrl, session.UserId, nonce);
                var next = new ApplicationDataCompositeValue
                {
                    [ServerUrlKey] = session.ServerUrl,
                    [UserIdKey] = session.UserId,
                    [UserNameKey] = session.UserName,
                    [NonceKey] = nonce
                };
                var added = new PasswordCredential(resource, name, session.AccessToken);
                _vault.Add(added);
                try
                {
                    if (ReadToken(resource, name) != session.AccessToken)
                        throw new InvalidOperationException("Credential verification failed.");
                    RemovePrevious(resource, name);
                    _settings.Values[CurrentKey] = next;
                }
                catch
                {
                    _vault.Remove(added);
                    throw;
                }
                return Task.CompletedTask;
            }
        }

        public Task ClearAsync()
        {
#if DEBUG
            if (Services.HarnessSession.Active) return Task.CompletedTask;
#endif
            lock (Sync)
            {
                RemovePrevious(Resource(false), null);
                _settings.Values.Remove(CurrentKey);
                return Task.CompletedTask;
            }
        }

        private void RemovePrevious(string? resource, string? keep)
        {
            _settings.Values.TryGetValue(UserIdKey, out var legacyUser);
            foreach (var credential in _vault.RetrieveAll())
            {
                if ((credential.Resource == resource && credential.UserName != keep) ||
                    (credential.Resource == VaultResource && credential.UserName == (legacyUser as string)))
                    _vault.Remove(credential);
            }
            _settings.Values.Remove(ServerUrlKey);
            _settings.Values.Remove(UserIdKey);
            _settings.Values.Remove(UserNameKey);
        }
    }
}
