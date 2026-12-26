using System.Threading.Tasks;
using System.Threading;
using System.Net.Http;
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
            public string VaultServer { get; init; } = Server;
            public string Credential => CredentialName(VaultServer, User, Nonce);
            public int Number { get; init; }
            public string ServerName { get; init; } = "";
            public string EmbyServerId { get; init; } = "";
            public List<Wire.ServerRoute> Routes { get; init; } =
                [new() { Id = Id, Url = Server, Alias = "" }];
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

#if DEBUG
        // Only the isolated integration app seeds a process-local directory.
        // Use production route preparation and commit without touching the vault.
        private static Catalog? _testRoutes;
        internal void BeginRouteTest(EmbySession session)
        {
            if (!Services.HarnessSession.Active || !ReferenceEquals(Services.HarnessSession.Session, session))
                throw new InvalidOperationException();
            lock (Sync)
            {
                session.LocalAccountId = NewId();
                var catalog = new Catalog { Active = session.LocalAccountId, Revision = NewId() };
                catalog.Entries.Add(new Entry(catalog.Active, session.ServerUrl, session.UserId, session.UserName,
                    NewId(), "", NewSeed(catalog), false) { EmbyServerId = session.EmbyServerId, Number = 1 });
                _testRoutes = catalog;
            }
        }
#endif

        private Catalog ReadCatalog()
        {
#if DEBUG
            if (_testRoutes is { } test)
            {
                var snapshot = new Catalog { Active = test.Active, Revision = test.Revision };
                snapshot.Entries.AddRange(test.Entries);
                return snapshot;
            }
#endif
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
                    catalog.Entries.Add(entry with { Number = 1 });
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
                var entry = new Entry(id, Get("url"), Get("user"), Get("name"),
                    Get("login"), Get("alias"), seed, Get("expired") == "1")
                {
                    VaultServer = Get("vault") is { Length: > 0 } origin ? origin : Get("url"),
                    Number = int.TryParse(Get("number"), out int number) ? number : catalog.Entries.Count + 1,
                    EmbyServerId = Get("embyId"), ServerName = Get("title")
                };
                if (Get("routes") is { Length: > 0 } routes)
                {
                    entry.Routes.Clear();
                    foreach (var key in routes.Split(','))
                    {
                        var url = Get(key + "url");
                        if (!Guid.TryParseExact(key, "N", out _) || !Allowed(url))
                            throw new InvalidOperationException("Invalid server route.");
                        entry.Routes.Add(new Wire.ServerRoute { Id = key, Url = url, Alias = Get(key + "alias") });
                    }
                    if (!entry.Routes.Any(r => r.Url == entry.Server))
                        throw new InvalidOperationException("Missing current route.");
                }
                catalog.Entries.Add(entry);
            }
            return catalog;
        }

        // One local settings write publishes both membership and the active pointer.
        private void Publish(Catalog catalog)
        {
            catalog.Revision = NewId();
#if DEBUG
            if (_testRoutes != null) { _testRoutes = catalog; return; }
#endif
            var data = new ApplicationDataCompositeValue
            {
                ["revision"] = catalog.Revision, ["active"] = catalog.Active,
                ["ids"] = string.Join(",", catalog.Entries.Select(e => e.Id))
            };
            foreach (var entry in catalog.Entries)
            {
                data[entry.Id + "url"] = entry.Server;
                if (entry.VaultServer != entry.Server) data[entry.Id + "vault"] = entry.VaultServer;
                data[entry.Id + "number"] = entry.Number.ToString(System.Globalization.CultureInfo.InvariantCulture);
                data[entry.Id + "embyId"] = entry.EmbyServerId;
                data[entry.Id + "title"] = entry.ServerName;
                data[entry.Id + "user"] = entry.User;
                data[entry.Id + "name"] = entry.Name;
                data[entry.Id + "login"] = entry.Nonce;
                data[entry.Id + "alias"] = entry.Alias;
                data[entry.Id + "seed"] = entry.Seed.ToString(System.Globalization.CultureInfo.InvariantCulture);
                data[entry.Id + "expired"] = entry.Expired ? "1" : "0";
                // Keep single-route entries as small as the legacy directory where possible.
                if (entry.Routes is [{ Alias.Length: 0 } only] && only.Id == entry.Id) continue;
                data[entry.Id + "routes"] = string.Join(",", entry.Routes.Select(r => r.Id));
                foreach (var route in entry.Routes)
                {
                    data[entry.Id + route.Id + "url"] = route.Url;
                    data[entry.Id + route.Id + "alias"] = route.Alias;
                }
            }
            _settings.Values[CatalogKey] = data;
        }

        private EmbySession? Open(Entry entry)
        {
#if DEBUG
            if (_testRoutes != null)
            {
                var session = Services.HarnessSession.Session;
                if (session == null || session.LocalAccountId != entry.Id || entry.Expired) return null;
                return new EmbySession { LocalAccountId = entry.Id, UserId = entry.User, UserName = entry.Name,
                    AccessToken = session.AccessToken, ServerUrl = entry.Server, EmbyServerId = entry.EmbyServerId };
            }
#endif
            if (entry.Expired || Resource(false) is not string resource) return null;
            string token;
            try { token = ReadToken(resource, entry.Credential); }
            catch (Exception error) when (error.HResult == unchecked((int)0x80070490)) { return null; }
            return string.IsNullOrWhiteSpace(token) ? null : new EmbySession
            {
                LocalAccountId = entry.Id, EmbyServerId = entry.EmbyServerId, ServerUrl = entry.Server, UserId = entry.User, UserName = entry.Name, AccessToken = token
            };
        }

        internal void Describe(Wire.BootstrapResult result)
        {
            lock (Sync)
            {
                var catalog = ReadCatalog();
                // The current account was already opened. For saved accounts
                // query vault metadata once, without retrieving their passwords.
                var resource = Resource(false);
                var saved = catalog.Entries.Any(e => e.Id != catalog.Active && !e.Expired)
                    ? _vault.RetrieveAll().Where(c => c.Resource == resource)
                        .Select(c => c.UserName).ToHashSet(StringComparer.Ordinal)
                    : null;
                result.Servers = catalog.Entries.Select(e => new Wire.SavedServer
                {
                    Id = e.Id, ServerUrl = e.Server, UserName = e.Name, Alias = e.Alias, IconSeed = e.Seed,
                    ServerName = e.ServerName, Number = e.Number, Routes = e.Routes,
                    Expired = e.Expired || (catalog.Active == e.Id ? result.Session == null : saved?.Contains(e.Credential) != true)
                }).ToList();
                result.ActiveServerId = result.Session == null ? "" : catalog.Active;
                result.Revision = catalog.Revision;
            }
        }

        private Catalog Checked(string? revision, bool allowTestRoutes = false)
        {
#if DEBUG
            if (Services.HarnessSession.Active && !(allowTestRoutes && _testRoutes != null)) throw new InvalidOperationException("Diagnostic session is read-only.");
#endif
            var catalog = ReadCatalog();
            if (revision != null && revision != catalog.Revision)
                throw new ServerProblem("server-changed");
            return catalog;
        }

        // Migrate Session.Current before binding the first Web scope. Recovery
        // and the last playback position both belong to a local account ID.
        internal EmbySession? ActiveAccount()
        {
            lock (Sync)
            {
                var catalog = ReadCatalog();
                return catalog.Active.Length == 0 ? null : Open(catalog.Find(catalog.Active));
            }
        }

        internal EmbySession? Candidate(string id, string revision)
        {
            lock (Sync) return Open(Checked(revision).Find(id));
        }

        internal void ExpireIfCurrent(SessionRecovery.Ticket ticket, EmbySession original)
        {
            lock (Sync)
            {
                if (!SessionRecovery.Shared.IsCurrent(ticket)) return;
                var catalog = ReadCatalog();
                var entry = catalog.Find(ticket.Id);
                var saved = Open(entry);
                if (saved == null || saved.ServerUrl != original.ServerUrl || !saved.SharesLoginWith(original))
                    throw new ServerProblem("server-changed");
                Change("expire", ticket.Id, null, catalog.Revision);
            }
        }

        internal (string Url, string User, string Name, string Identity) RenewalTarget(Wire.LoginPayload login)
        {
            lock (Sync)
            {
                if (string.IsNullOrEmpty(login.Revision)) throw new ServerProblem("server-changed");
                var entry = Checked(login.Revision).Find(login.ServerId);
                if (Endpoint(login.ServerUrl) != Endpoint(entry.Server))
                    throw new ServerProblem("server-mismatch");
                return (entry.Server, entry.User, entry.Name, entry.EmbyServerId);
            }
        }

        internal sealed record RoutePlan(EmbySession? Session, bool ChangesActiveRoute, Action Commit);

        internal async Task<RoutePlan> PrepareRouteAsync(Wire.ServerChange change, HttpClient http,
            Func<EmbySession, Task> validateAccount, CancellationToken cancellation)
        {
            Entry before;
            ServerRoutes routes;
            bool active;
            string endpoint;
            EmbySession? session;
            lock (Sync)
            {
                var catalog = Checked(change.Revision, allowTestRoutes: true);
                before = catalog.Find(change.ServerId);
                active = catalog.Active == before.Id;
                routes = new ServerRoutes(before.Server, before.Routes).Change(change);
                if (catalog.Entries.Any(e => e.Id != before.Id && e.User == before.User &&
                    e.Routes.Any(a => routes.Items.Any(b => Endpoint(a.Url) == Endpoint(b.Url)))))
                    throw new ServerProblem("route-duplicate");
                // Validate a newly entered address even when it will be saved inactive.
                endpoint = routes.Items.FirstOrDefault(route => !before.Routes.Any(old => old.Url == route.Url))?.Url
                    ?? routes.Current;
                session = endpoint == before.Server ? null : Open(before);
            }
            var identity = before.EmbyServerId;
            if (endpoint != before.Server)
            {
                if (session == null) throw new ServerProblem("server-expired");
                http.Timeout = TimeSpan.FromSeconds(8);
                if (identity.Length == 0)
                {
                    // An unavailable legacy endpoint cannot vouch for the candidate.
                    // Fall through to explicit consent, never adopt the candidate's ID.
                    try { identity = await ReadRouteIdentityAsync(http, before.Server, cancellation); }
                    catch (ServerProblem) { cancellation.ThrowIfCancellationRequested(); }
                }
                var target = await ReadRouteIdentityAsync(http, endpoint, cancellation);
                if (identity.Length > 0 && target.Length > 0)
                {
                    if (identity != target) throw new ServerProblem("route-mismatch");
                }
                else if (string.IsNullOrEmpty(change.ConfirmedUrl) ||
                    ServerRoutes.Normalize(change.ConfirmedUrl) != ServerRoutes.Normalize(endpoint))
                    throw new ServerProblem("route-confirm");
                // A candidate can never supply a missing identity for the original account.
                session.ServerUrl = endpoint;
                session.EmbyServerId = identity;
                cancellation.ThrowIfCancellationRequested();
                await validateAccount(session);
            }

            return new RoutePlan(session, active && routes.Current != before.Server, () =>
            {
                cancellation.ThrowIfCancellationRequested();
                lock (Sync)
                {
                    var catalog = Checked(change.Revision, allowTestRoutes: true);
                    var index = catalog.Entries.IndexOf(catalog.Find(before.Id));
                    catalog.Entries[index] = before with
                    {
                        Server = routes.Current, Routes = routes.Items.ToList(), EmbyServerId = identity
                    };
                    Publish(catalog);
                    if (routes.Current != before.Server) SessionRecovery.Shared.Invalidate(before.Id);
                }
            });
        }

        private static async Task<string> ReadRouteIdentityAsync(HttpClient http, string endpoint,
            CancellationToken cancellation)
        {
            try
            {
                var (id, _) = await EmbyApiClient.PublicIdentityAsync(http, endpoint, cancellation);
                return id;
            }
            catch (OperationCanceledException) when (!cancellation.IsCancellationRequested)
            {
                throw new ServerProblem("route-identity-timeout");
            }
            catch (ParentalControlException) { throw new ServerProblem("parental-control"); }
            catch (HttpRequestException error) when (error.StatusCode == System.Net.HttpStatusCode.Forbidden)
            {
                throw new ServerProblem("access-denied");
            }
            catch (HttpRequestException error) when ((int?)error.StatusCode is >= 300 and < 400)
            {
                throw new ServerProblem("route-redirect");
            }
            catch (Exception error) when (error is HttpRequestException or System.Text.Json.JsonException)
            {
                throw new ServerProblem(error is HttpRequestException { HttpRequestError: HttpRequestError.SecureConnectionError }
                    ? "route-tls" : "route-identity");
            }
        }

        internal void Change(string action, string? id, string? alias, string revision)
        {
            lock (Sync)
            {
                // An expired test route belongs to the volatile catalog. All other
                // account mutations must remain disabled during harness playback.
                var catalog = Checked(revision, allowTestRoutes: action == "expire");
                var previous = catalog.Active;
                var removed = action == "clear" ? catalog.Entries.Select(x => x.Id).ToArray() : Array.Empty<string>();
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
                if (action == "select" && previous != catalog.Active)
                {
                    SessionRecovery.Shared.Invalidate(previous);
                    SessionRecovery.Shared.Invalidate(catalog.Active);
                }
                if (action == "remove") SessionRecovery.Shared.Invalidate(id!);
                foreach (var key in removed) SessionRecovery.Shared.Invalidate(key);
                if (action is "remove" or "clear") CleanOrphans(catalog);
            }
        }

        private static string CleanAlias(string? alias) =>
            alias?.Trim() is { Length: <= 64 } name ? name : throw new ServerProblem("server-name");

        private static string Endpoint(string value) => new Uri(value).AbsoluteUri.TrimEnd('/');

        internal void SaveProfile(EmbySession session, Wire.LoginPayload login, string title = "")
        {
            if (!Allowed(session.ServerUrl) || string.IsNullOrWhiteSpace(session.UserId) ||
                string.IsNullOrWhiteSpace(session.AccessToken)) throw new InvalidOperationException();
            lock (Sync)
            {
                var catalog = Checked(string.IsNullOrEmpty(login.Revision) ? null : login.Revision);
                if (!string.IsNullOrEmpty(login.ServerId))
                {
                    var original = RenewalTarget(login);
                    if (original.User != session.UserId || Endpoint(session.ServerUrl) != Endpoint(original.Url))
                        throw new ServerProblem("server-mismatch");
                    session.ServerUrl = original.Url;
                }
                var prior = catalog.Entries.FirstOrDefault(e => e.Routes.Any(r => Endpoint(r.Url) == Endpoint(session.ServerUrl))
                    && e.User == session.UserId);
                if (!string.IsNullOrEmpty(login.ServerId) && prior?.Id != login.ServerId)
                    throw new ServerProblem("server-mismatch");
                if (prior == null && catalog.Entries.Count >= 19) throw new ServerProblem("server-limit");
                var alias = string.IsNullOrWhiteSpace(login.Alias) ? prior?.Alias ?? "" : CleanAlias(login.Alias);
                if (prior != null && prior.EmbyServerId.Length > 0 && session.EmbyServerId.Length > 0 &&
                    prior.EmbyServerId != session.EmbyServerId) throw new ServerProblem("server-mismatch");
                var next = new Entry(prior?.Id ?? NewId(), session.ServerUrl, session.UserId, session.UserName ?? "",
                    NewId(), alias, prior?.Seed ?? NewSeed(catalog), false)
                {
                    Number = prior?.Number ?? Enumerable.Range(1, 20).First(n => !catalog.Entries.Any(e => e.Number == n)),
                    EmbyServerId = session.EmbyServerId.Length > 0 ? session.EmbyServerId : prior?.EmbyServerId ?? "",
                    ServerName = prior?.ServerName is { Length: > 0 } saved ? saved : title
                };
                if (prior != null)
                    next = next with { Routes = prior.Routes.Select(r => Endpoint(r.Url) != Endpoint(session.ServerUrl)
                        ? r : new Wire.ServerRoute { Id = r.Id, Alias = r.Alias, Url = session.ServerUrl }).ToList() };
                CleanOrphans(catalog);
                if (prior == null) catalog.Entries.Add(next);
                else catalog.Entries[catalog.Entries.IndexOf(prior)] = next;
                var previous = catalog.Active;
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
                SessionRecovery.Shared.Invalidate(next.Id);
                if (previous != catalog.Active) SessionRecovery.Shared.Invalidate(previous);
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
            if (Services.HarnessSession.Active)
            {
                lock (Sync)
                {
                    if (_testRoutes is { } directory)
                        return Task.FromResult(directory.Active == "" ? null : Open(directory.Find(directory.Active)));
                }
                if (Services.HarnessSession.RequiresLogin ||
                    (!Services.HarnessSession.Discover && !Services.HarnessSession.Remote))
                    return Task.FromResult(Services.HarnessSession.Session);
            }
#endif
            lock (Sync)
            {
                if (_settings.Values.ContainsKey(CatalogKey)) return Task.FromResult(ActiveAccount());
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
                if (_settings.Values.ContainsKey(CatalogKey)) Change("clear", null, null, ReadCatalog().Revision);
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
