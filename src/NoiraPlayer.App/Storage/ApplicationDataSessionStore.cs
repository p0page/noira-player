using System.Threading.Tasks;
using System.Collections.Generic;
using System.Linq;
using NoiraPlayer.Core.Contracts;
using System;
using System.Security.Cryptography;
using System.Text;
using NoiraPlayer.Core.Emby;
using NoiraPlayer.Core.Storage;
using Windows.Security.Credentials;
using Windows.Storage;

namespace NoiraPlayer.App.Storage
{
    internal sealed class ServerProblem(string code) : Exception(code)
    {
        internal string Code => Message;
    }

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

        internal static bool Allowed(string server) =>
            Uri.TryCreate(server, UriKind.Absolute, out var uri) &&
            uri.UserInfo.Length == 0 && uri.Host.Length > 0 && uri.Query.Length == 0 &&
            uri.Fragment.Length == 0 && !server.Contains('\\') &&
            (uri.Scheme == Uri.UriSchemeHttps || uri.Scheme == Uri.UriSchemeHttp);

        private static string CredentialName(string server, string user, string nonce) =>
            Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(server + "\n" + user + "\n" + nonce)));

        private string ReadToken(string resource, string name)
        {
            var credential = _vault.Retrieve(resource, name);
            credential.RetrievePassword();
            return credential.Password;
        }

        private const string CatalogKey = "Session.Servers";
        private sealed record Entry(string Id, string Server, string User, string Name, string Nonce,
            string Alias, long Seed, bool Expired)
        {
            public string Credential => CredentialName(Server, User, Nonce);
        }

        private sealed class Catalog
        {
            public string Active = "";
            public string Revision = "";
            public List<Entry> Entries { get; } = new();
            public Entry Find(string? id) => Entries.FirstOrDefault(e => e.Id == id)
                ?? throw new InvalidOperationException("Unknown server.");
        }

        private static string NewId() => Guid.NewGuid().ToString("N");

        private static long NewSeed(Catalog catalog)
        {
            long seed;
            do { seed = BitConverter.ToUInt32(RandomNumberGenerator.GetBytes(4)); }
            while (catalog.Entries.Any(e => e.Seed == seed));
            return seed;
        }

        private static string Field(ApplicationDataCompositeValue data, string key) =>
            data.TryGetValue(key, out var value) && value is string text ? text : "";

        private Catalog ReadCatalog()
        {
            var catalog = new Catalog();
            if (!_settings.Values.TryGetValue(CatalogKey, out var raw))
            {
                if (_settings.Values.TryGetValue(CurrentKey, out var old) &&
                    old is ApplicationDataCompositeValue legacy &&
                    Allowed(Field(legacy, ServerUrlKey)) && Field(legacy, UserIdKey).Length > 0 &&
                    Guid.TryParseExact(Field(legacy, NonceKey), "N", out _) && Resource(false) != null)
                {
                    var entry = new Entry(NewId(), Field(legacy, ServerUrlKey), Field(legacy, UserIdKey),
                        Field(legacy, UserNameKey), Field(legacy, NonceKey), "", NewSeed(catalog), false);
                    if (Open(entry) != null) catalog.Active = entry.Id;
                    else entry = entry with { Expired = true };
                    catalog.Entries.Add(entry);
                }
                Publish(catalog);
                _settings.Values.Remove(CurrentKey);
                return catalog;
            }
            if (raw is not ApplicationDataCompositeValue data || !Guid.TryParseExact(Field(data, "revision"), "N", out _))
                throw new InvalidOperationException("Invalid server directory.");
            catalog.Revision = Field(data, "revision");
            catalog.Active = Field(data, "active");
            foreach (var id in Field(data, "ids").Split(',', StringSplitOptions.RemoveEmptyEntries))
            {
                string Get(string field) => Field(data, id + field);
                if (!Guid.TryParseExact(id, "N", out _) || !Allowed(Get("url")) ||
                    !Guid.TryParseExact(Get("login"), "N", out _) || Get("user").Length == 0 ||
                    !uint.TryParse(Get("seed"), out var seed))
                    throw new InvalidOperationException("Invalid server entry.");
                catalog.Entries.Add(new Entry(id, Get("url"), Get("user"), Get("name"),
                    Get("login"), Get("alias"), seed, Get("expired") == "1"));
            }
            return catalog;
        }

        // One local settings write publishes both membership and the active pointer.
        private void Publish(Catalog catalog)
        {
            catalog.Revision = NewId();
            var data = new ApplicationDataCompositeValue
            {
                ["revision"] = catalog.Revision, ["active"] = catalog.Active,
                ["ids"] = string.Join(",", catalog.Entries.Select(e => e.Id))
            };
            foreach (var entry in catalog.Entries)
            {
                data[entry.Id + "url"] = entry.Server;
                data[entry.Id + "user"] = entry.User;
                data[entry.Id + "name"] = entry.Name;
                data[entry.Id + "login"] = entry.Nonce;
                data[entry.Id + "alias"] = entry.Alias;
                data[entry.Id + "seed"] = entry.Seed.ToString(System.Globalization.CultureInfo.InvariantCulture);
                data[entry.Id + "expired"] = entry.Expired ? "1" : "0";
            }
            _settings.Values[CatalogKey] = data;
        }

        private EmbySession? Open(Entry entry)
        {
            if (entry.Expired || Resource(false) is not string resource) return null;
            string token;
            try { token = ReadToken(resource, entry.Credential); }
            catch (Exception error) when (error.HResult == unchecked((int)0x80070490)) { return null; }
            return string.IsNullOrWhiteSpace(token) ? null : new EmbySession
            {
                ServerUrl = entry.Server, UserId = entry.User, UserName = entry.Name, AccessToken = token
            };
        }

        internal void Describe(Wire.BootstrapResult result)
        {
            lock (Sync)
            {
                var catalog = ReadCatalog();
                result.Servers = catalog.Entries.Select(e => new Wire.SavedServer
                {
                    Id = e.Id, ServerUrl = e.Server, UserName = e.Name, Alias = e.Alias, IconSeed = e.Seed,
                    Expired = e.Expired || (catalog.Active == e.Id && result.Session == null)
                }).ToList();
                result.ActiveServerId = result.Session == null ? "" : catalog.Active;
                result.Revision = catalog.Revision;
            }
        }

        private Catalog Checked(string? revision)
        {
#if DEBUG
            if (Services.HarnessSession.Active) throw new InvalidOperationException("Diagnostic session is read-only.");
#endif
            var catalog = ReadCatalog();
            if (revision != null && revision != catalog.Revision)
                throw new ServerProblem("server-changed");
            return catalog;
        }

        internal EmbySession? Candidate(string id, string revision)
        {
            lock (Sync) return Open(Checked(revision).Find(id));
        }

        internal void Change(string action, string? id, string? alias, string revision)
        {
            lock (Sync)
            {
                var catalog = Checked(revision);
                if (action == "clear") { catalog.Entries.Clear(); catalog.Active = ""; }
                else
                {
                    var e = catalog.Find(id);
                    var i = catalog.Entries.IndexOf(e);
                    switch (action)
                    {
                        case "select":
                            if (Open(e) == null) throw new ServerProblem("server-expired");
                            catalog.Active = e.Id;
                            break;
                        case "rename":
                            catalog.Entries[i] = e with { Alias = CleanAlias(alias) };
                            break;
                        case "expire":
                            catalog.Entries[i] = e with { Expired = true };
                            if (catalog.Active == e.Id) catalog.Active = "";
                            break;
                        case "remove":
                            catalog.Entries.RemoveAt(i);
                            if (catalog.Active == e.Id) catalog.Active = "";
                            break;
                        default: throw new InvalidOperationException();
                    }
                }
                Publish(catalog);
                if (action is "remove" or "clear") CleanOrphans(catalog);
            }
        }

        private static string CleanAlias(string? alias) =>
            alias?.Trim() is { Length: <= 64 } name ? name : throw new ServerProblem("server-name");

        private static string Endpoint(string value) => new Uri(value).AbsoluteUri.TrimEnd('/');

        internal void SaveProfile(EmbySession session, Wire.LoginPayload login)
        {
            if (!Allowed(session.ServerUrl) || string.IsNullOrWhiteSpace(session.UserId) ||
                string.IsNullOrWhiteSpace(session.AccessToken)) throw new InvalidOperationException();
            lock (Sync)
            {
                var catalog = Checked(string.IsNullOrEmpty(login.Revision) ? null : login.Revision);
                var prior = catalog.Entries.FirstOrDefault(e => Endpoint(e.Server) == Endpoint(session.ServerUrl)
                    && e.User == session.UserId);
                if (!string.IsNullOrEmpty(login.ServerId) && prior?.Id != login.ServerId)
                    throw new ServerProblem("server-mismatch");
                if (prior == null && catalog.Entries.Count >= 19) throw new ServerProblem("server-limit");
                var alias = string.IsNullOrWhiteSpace(login.Alias) ? prior?.Alias ?? "" : CleanAlias(login.Alias);
                var next = new Entry(prior?.Id ?? NewId(), session.ServerUrl, session.UserId, session.UserName ?? "",
                    NewId(), alias, prior?.Seed ?? NewSeed(catalog), false);
                CleanOrphans(catalog);
                if (prior == null) catalog.Entries.Add(next);
                else catalog.Entries[catalog.Entries.IndexOf(prior)] = next;
                if (login.SaveOnly != true) catalog.Active = next.Id;
                var resource = Resource(true)!;
                var added = new PasswordCredential(resource, next.Credential, session.AccessToken);
                _vault.Add(added);
                try
                {
                    if (ReadToken(resource, next.Credential) != session.AccessToken) throw new InvalidOperationException();
                    Publish(catalog);
                }
                catch
                {
                    _vault.Remove(added);
                    throw;
                }
                // A published entry must never lose its new token on old-token cleanup failure.
                if (prior != null)
                    try { CleanOrphans(catalog); }
                    catch (Exception) { /* Retry on the next write. */ }
            }
        }

        private void CleanOrphans(Catalog catalog)
        {
            var resource = Resource(false);
            _settings.Values.TryGetValue(UserIdKey, out var legacyUser);
            var keep = catalog.Entries.Select(e => e.Credential).ToHashSet(StringComparer.Ordinal);
            foreach (var credential in _vault.RetrieveAll())
                if ((credential.Resource == resource && !keep.Contains(credential.UserName)) ||
                    (credential.Resource == VaultResource && credential.UserName == (legacyUser as string)))
                    _vault.Remove(credential);
            _settings.Values.Remove(ServerUrlKey);
            _settings.Values.Remove(UserIdKey);
            _settings.Values.Remove(UserNameKey);
        }

        public Task<EmbySession?> LoadAsync()
        {
#if DEBUG
            if (Services.HarnessSession.Active && !Services.HarnessSession.Discover &&
                (!Services.HarnessSession.Remote || Services.HarnessSession.Session != null))
                return Task.FromResult(Services.HarnessSession.Session);
#endif
            lock (Sync)
            {
                if (_settings.Values.ContainsKey(CatalogKey))
                {
                    var c = ReadCatalog();
                    return Task.FromResult(c.Active == "" ? null : Open(c.Find(c.Active)));
                }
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
                if (_settings.Values.ContainsKey(CatalogKey))
                {
                    SaveProfile(session, new Wire.LoginPayload { ServerUrl = session.ServerUrl, Username = session.UserName, Password = "" });
                    return Task.CompletedTask;
                }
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
                if (_settings.Values.ContainsKey(CatalogKey)) Publish(new Catalog());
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
