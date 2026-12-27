using System;
using System.IO;
using System.Net.Http;
using System.Threading;
using System.Text.Json;
using System.Threading.Tasks;
using NoiraPlayer.App.Navigation;
using NoiraPlayer.App.Services;
using NoiraPlayer.App.Storage;
using NoiraPlayer.App.ViewModels;
using NoiraPlayer.Core.Contracts;
using NoiraPlayer.Core.Emby;
using NoiraPlayer.Core.Storage;

namespace NoiraPlayer.App.Web
{
    internal readonly record struct EditorBounds(double X, double Y, double Width, double Height, double FontSize, string Placeholder);

    internal sealed class NoiraWebBridge
    {
        private readonly ISessionStore _sessionStore;
        private PlaybackPreferenceStore? _preferences;
        private PlaybackPreferenceStore Preferences => _preferences ??= new PlaybackPreferenceStore();
        private readonly EmbyMetadataTransport _metadataTransport;
        private PlaybackInfoHandoff? _playbackInfo;
        private (string Account, string User, Wire.LocalPlaybackStop Stop)? _lastStop;

        // Only the latest real stop, independent of report completion and Web client lifetime.
        // Reference equality protects against a late receipt, including reused Web playback IDs.
        internal async Task RememberStopAsync(Wire.HostPlaybackReturnedEvent message, Task<string> report)
        {
            if (_artworkContext?.Session is not { } owner || owner.LocalAccountId.Length == 0 ||
                string.IsNullOrEmpty(message.ItemId) || message.PositionTicks is not long ticks || ticks < 0) return;
            var stop = new Wire.LocalPlaybackStop
            {
                ItemId = message.ItemId, MediaSourceId = message.MediaSourceId ?? "",
                PositionTicks = ticks, Completed = message.Completed == true,
                StoppedAt = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds()
            };
            _lastStop = (owner.LocalAccountId, owner.UserId, stop);
            try
            {
                if (await report == "accepted" && ReferenceEquals(_lastStop?.Stop, stop)) _lastStop = null;
            }
            catch (Exception) { /* A missing receipt leaves the stop unconfirmed. */ }
        }
        private (EmbySession Session, EmbyClientOptions Options)? _artworkContext;
        internal Func<string, string, EditorBounds, Task<string?>>? EditTextField { get; set; }

        public NoiraWebBridge()
            : this(new ApplicationDataSessionStore(), EmbyMetadataTransport.CreateDefault())
        {
        }

        internal NoiraWebBridge(ISessionStore sessionStore)
            : this(sessionStore, EmbyMetadataTransport.CreateDefault())
        {
        }

        internal NoiraWebBridge(
            ISessionStore sessionStore,
            EmbyMetadataTransport metadataTransport,
            PlaybackPreferenceStore? preferences = null)
        {
            _preferences = preferences;
            _sessionStore = sessionStore ?? throw new ArgumentNullException(nameof(sessionStore));
            _metadataTransport = metadataTransport ?? throw new ArgumentNullException(nameof(metadataTransport));
        }

        public async Task<NoiraWebBridgeResult> HandleAsync(
            string messageSource,
            Uri allowedPageSource,
            string messageJson)
        {
            if (!IsAllowedSource(messageSource, allowedPageSource))
            {
                return Result(Error("", "disallowed-origin", "The bridge message origin is not allowed."));
            }

            var responseId = "";
            try
            {
                using var document = JsonDocument.Parse(messageJson);
                var root = document.RootElement;
                var id = ReadString(root, "id");
                responseId = id;
                if (string.IsNullOrWhiteSpace(id))
                {
                    return Result(Error("", "invalid-message", "Bridge messages require an id."));
                }

                switch (ReadString(root, "type"))
                {
                    case Wire.AuthBootstrap:
                        await _write.WaitAsync();
                        try
                        {
                            var saved = await SnapshotAsync();
#if DEBUG
                            if (HarnessSession.LocalSeek) HarnessSession.Mark(saved.Session == null ? "session-missing" : "session-loaded");
#endif
                            return Result(Wire.ReplyAuthBootstrap(id, saved));
                        }
                        finally { _write.Release(); }

                    case Wire.DiagnosticsHomeRendered:
                        if (!HomeEvidenceRequested || _artworkContext == null)
                            return Result(Error(id, "not-requested", "Home verification is inactive."));
                        var evidence = Wire.ReadHomeRenderPayload(root);
                        if (evidence.Page != "Home" || evidence.RenderStage != "supplemental" ||
                            evidence.LibraryCount < 0 || evidence.RowCount < 0)
                            return Result(Error(id, "invalid-evidence", "Unexpected home report."));
                        await File.WriteAllTextAsync(HomeEvidencePath,
                            JsonSerializer.Serialize(evidence, BridgeJson.Default.HomeRenderPayload));
                        return Result(Wire.ReplyDiagnosticsHomeRendered(id, new Wire.Empty()));

                    case Wire.SettingsLanguage:
                        AppLanguage.Set(Wire.ReadSettingsPayload(root).Language);
                        return Result(Wire.ReplySettingsLanguage(id, new Wire.Empty()));

                    case Wire.SettingsGetAudioDelay:
                        var defaults = Preferences.ReadAudioDefaults();
                        return Result(Wire.ReplySettingsGetAudioDelay(id, new Wire.AudioDelayDefaults
                        {
                            SdrMs = defaults.SdrMs, HdrMs = defaults.HdrMs
                        }));

                    case Wire.SettingsSetAudioDelay:
                        var delay = Wire.ReadAudioDelayDefaults(root);
                        Preferences.SaveAudioDefaults(new(delay.SdrMs, delay.HdrMs));
                        return Result(Wire.ReplySettingsSetAudioDelay(id, new Wire.Empty()));

                    case Wire.ServersChange:
                        var change = Wire.ReadServerChange(root);
                        if (change.Action == "cancel")
                        {
                            if (change.CancelRequestId == _writeId) _cancellation?.Cancel();
                            await _write.WaitAsync();
                            try { return Result(Wire.ReplyServersChange(id, await SnapshotAsync())); }
                            finally { _write.Release(); }
                        }
                        return await MutateAsync(id, async () =>
                            Result(Wire.ReplyServersChange(id, await ChangeServerAsync(change))));

                    case Wire.AuthLogin:
                        return await MutateAsync(id, () => LoginAsync(id, root));

                    case Wire.AuthEditField:
                    case Wire.SearchEditQuery:
                        if (EditTextField == null)
                            return Result(Error(id, "editor-unavailable", "The text editor is unavailable."));
                        var editor = Wire.ReadEditorPayload(root);
                        var search = ReadString(root, "type") == Wire.SearchEditQuery;
                        var field = search
                            ? "search" : editor.Field ?? "";
                        double Fraction(long? value) => Math.Clamp(value ?? 0, 0, 10000) / 10000d;
                        var bounds = new EditorBounds(Fraction(editor.X), Fraction(editor.Y), Fraction(editor.Width),
                            Fraction(editor.Height), Fraction(editor.FontSize), editor.Placeholder ?? "");
                        var value = await EditTextField(field, editor.Value, bounds);
                        var edited = new Wire.EditorResult { Value = value };
                        return Result(search ? Wire.ReplySearchEditQuery(id, edited) : Wire.ReplyAuthEditField(id, edited));

                    case Wire.AuthLogout:
                        if (PlaybackBusy?.Invoke() == true || _write.CurrentCount == 0)
                            return Result(Error(id, "server-busy", "Server busy."));
                        try { await _sessionStore.ClearAsync(); }
                        catch (Exception)
                        {
                            return Result(Error(id, "logout-incomplete", "Could not clear the saved sign-in."));
                        }
                        _lastStop = null;
                        BindArtwork(null);
                        return Result(Wire.ReplyAuthLogout(id, new Wire.LogoutResult { SignedOut = true }));

                    case Wire.EmbyGet:
                        return await GetEmbyAsync(id, root);

                    case Wire.EmbySetUserData:
                        return await SetUserDataAsync(id, root);

                    case Wire.PlaybackNativePlayItem:
                        if (_write.CurrentCount == 0 || !Matches(Wire.ReadPlayPayload(root).Scope))
                            return Result(Error(id, "server-busy", "Playback session unavailable."));
                        return CreatePlaybackResult(id, root);

                    default:
                        return Result(Error(id, "unknown-command", "Unknown bridge command."));
                }
            }
            catch (ParentalControlException) { return Result(Error(responseId, "parental-control", "Parental controls.")); }
            catch (HttpRequestException ex) when (ex.StatusCode == System.Net.HttpStatusCode.Forbidden)
            { return Result(Error(responseId, "access-denied", "Access denied.")); }
            catch (JsonException)
            {
                return Result(Error("", "invalid-message", "The bridge message is not valid JSON."));
            }
            catch (Exception)
            {
                return Result(Error(responseId, "bridge-failed", "The native bridge could not complete the request."));
            }
        }

        internal static bool IsAllowedSource(string source, Uri allowedPageSource)
        {
            if (allowedPageSource == null ||
                !Uri.TryCreate(source, UriKind.Absolute, out var sourceUri))
            {
                return false;
            }

            return Uri.Compare(
                sourceUri,
                allowedPageSource,
                UriComponents.SchemeAndServer,
                UriFormat.SafeUnescaped,
                StringComparison.OrdinalIgnoreCase) == 0;
        }

        private string _scope = "";
        private readonly SemaphoreSlim _write = new(1, 1);
        private CancellationTokenSource? _cancellation;
        private string? _writeId;
        internal Func<bool>? PlaybackBusy { get; set; }

        private ApplicationDataSessionStore? Directory
        {
            get
            {
#if DEBUG
                if (HarnessSession.Active) return null;
#endif
                return _sessionStore as ApplicationDataSessionStore;
            }
        }

        private async Task<NoiraWebBridgeResult> MutateAsync(string id, Func<Task<NoiraWebBridgeResult>> operation)
        {
            if (PlaybackBusy?.Invoke() == true || !_write.Wait(0))
                return Result(Error(id, "server-busy", "A server change or playback is in progress."));
            using var cancellation = new CancellationTokenSource();
            _writeId = id;
            _cancellation = cancellation;
            try { return await operation(); }
            catch (ParentalControlException) { return Result(Error(id, "parental-control", "Parental controls.")); }
            catch (HttpRequestException ex) when (ex.StatusCode == System.Net.HttpStatusCode.Forbidden)
            { return Result(Error(id, "access-denied", "Access denied.")); }
            catch (RouteProblem problem) { return Result(Error(id, problem.Message, "Invalid route.")); }
            catch (ServerProblem problem) { return Result(Error(id, problem.Code, "Unable to change server.")); }
            catch (OperationCanceledException) when (cancellation.IsCancellationRequested)
            { return Result(Error(id, "server-cancelled", "Cancelled.")); }
            catch (OperationCanceledException) { return Result(Error(id, "login-timeout", "Timed out.")); }
            catch (JsonException) { return Result(Error(id, "login-connection", "Invalid server response.")); }
            catch (HttpRequestException ex) when (ex.HttpRequestError == HttpRequestError.SecureConnectionError)
            { return Result(Error(id, "login-tls", "Secure connection failed.")); }
            catch (HttpRequestException) { return Result(Error(id, "login-connection", "Unable to connect.")); }
            finally { _writeId = null; _cancellation = null; _write.Release(); }
        }

        private async Task ValidateAsync(EmbySession candidate)
        {
            using var http = EmbyClientFactory.CreateValidationClient();
            var token = _cancellation!.Token;
            token.ThrowIfCancellationRequested();
            await EmbyClientFactory.Create(http, candidate).GetUserViewsAsync(candidate, token, requireItems: true);
            token.ThrowIfCancellationRequested();
            if (PlaybackBusy?.Invoke() == true) throw new ServerProblem("server-busy");
        }

        private async Task<Wire.BootstrapResult> ChangeServerAsync(Wire.ServerChange change)
        {
            var store = Directory ?? throw new ServerProblem("server-readonly");
            var target = change.ServerId ?? "";
            if (change.Action is "route-add" or "route-edit" or "route-select" or "route-remove")
            {
                using var http = EmbyClientFactory.CreateValidationClient();
                var ticket = SessionRecovery.Shared.Capture(target);
                var original = store.Candidate(target, change.Revision);
                var plan = await store.PrepareRouteAsync(change, http,
                    session => SessionValidation.ValidateRouteAsync(() => ValidateAsync(session),
                        () => SessionValidation.CheckAsync(ticket, original ?? throw new ServerProblem("server-expired"), store),
                        _cancellation!.Token), _cancellation!.Token);
                if (PlaybackBusy?.Invoke() == true) throw new ServerProblem("server-busy");
                plan.Commit();
                if (plan.ChangesActiveRoute && plan.Session != null && RefreshRoute(plan.Session) is { } updated) return updated;
                return await SnapshotAsync();
            }
            if (change.Action == "select")
            {
                var candidate = store.Candidate(target, change.Revision) ?? throw new ServerProblem("server-expired");
                var ticket = SessionRecovery.Shared.Capture(target);
                var result = await SessionValidation.CheckAsync(ticket, candidate, store).WaitAsync(_cancellation!.Token);
                if (result != SessionRecovery.Result.Valid) throw new ServerProblem(SessionValidation.Error(result));
                _cancellation.Token.ThrowIfCancellationRequested();
            }
            else if (change.Action is not ("rename" or "remove" or "clear"))
                throw new ServerProblem("invalid-action");
            store.Change(change.Action, target, change.Alias, change.Revision);
            if (change.Action == "clear" || change.Action == "remove" && target == _lastStop?.Account)
                _lastStop = null;
            return await SnapshotAsync();
        }

        // Only verified routes for the same account can retain the browse scope.
        // Web requests use relative paths, so the focused page and play history survive.
        internal Wire.BootstrapResult? RefreshRoute(EmbySession session)
        {
            var old = _artworkContext?.Session;
            // If playback expired after a switch, preserve the old scope until
            // PendingExpiry has been delivered. The catalog now has no active entry.
            if (old == null || old.LocalAccountId != session.LocalAccountId || !old.SharesLoginWith(session) ||
                SessionRecovery.Shared.IsExpired(session.LocalAccountId)) return null;
            var scope = _scope;
            BindArtwork(session);
            _scope = scope;
            return CreateBootstrap(session);
        }

        private async Task<Wire.BootstrapResult> SnapshotAsync()
        {
            var session = Directory is { } directory ? directory.ActiveAccount() : await _sessionStore.LoadAsync();
            var old = _artworkContext?.Session;
            if (old?.LocalAccountId != session?.LocalAccountId || old?.ServerUrl != session?.ServerUrl ||
                (session != null && old?.SharesLoginWith(session) != true))
                BindArtwork(session);
            return CreateBootstrap(session);
        }

        private static async Task<string> ReadServerNameAsync(EmbySession session, CancellationToken token)
        {
            using var http = EmbyClientFactory.CreateValidationClient();
            http.Timeout = TimeSpan.FromSeconds(3);
            try
            {
                var info = await EmbyApiClient.PublicIdentityAsync(http, session.ServerUrl, token);
                if (session.EmbyServerId.Length > 0 && info.Id.Length > 0 && info.Id != session.EmbyServerId) throw new ServerProblem("server-mismatch");
                if (session.EmbyServerId.Length == 0) session.EmbyServerId = info.Id;
                return info.Name.Length <= 64 ? info.Name : "";
            }
            catch (Exception ex) when (ex is HttpRequestException or JsonException or OperationCanceledException)
            {
                token.ThrowIfCancellationRequested();
                return "";
            }
        }

        private async Task<NoiraWebBridgeResult> LoginAsync(string id, JsonElement root)
        {
            var credentials = Wire.ReadLoginPayload(root);
            if (!ApplicationDataSessionStore.Allowed(credentials.ServerUrl))
                return Result(Error(id, "login-tls", "Invalid server endpoint."));
            var store = Directory;
            if (!string.IsNullOrEmpty(credentials.ServerId))
            {
                var saved = (store ?? throw new ServerProblem("server-mismatch")).RenewalTarget(credentials);
                credentials.ServerUrl = saved.Url;
                if (saved.Identity.Length > 0)
                {
                    using var http = EmbyClientFactory.CreateValidationClient();
                    var info = await EmbyApiClient.PublicIdentityAsync(http, saved.Url, _cancellation!.Token);
                    if (info.Id.Length > 0 && saved.Identity != info.Id) throw new ServerProblem("server-mismatch");
                }
            }
            var login = new LoginViewModel(_sessionStore)
            {
                ServerUrl = credentials.ServerUrl, UserName = credentials.Username, Password = credentials.Password
            };
            if (!await login.ConnectAsync(persist: store == null, cancellation: _cancellation!.Token))
            {
                _cancellation.Token.ThrowIfCancellationRequested();
                return Result(Error(id, login.ErrorCode, login.Status));
            }
            if (store != null)
            {
                var candidate = login.AuthenticatedSession!;
                if (!string.IsNullOrEmpty(credentials.ServerId))
                {
                    var saved = store.RenewalTarget(credentials);
                    if (saved.User != candidate.UserId || (saved.Identity.Length > 0 &&
                        candidate.EmbyServerId.Length > 0 && saved.Identity != candidate.EmbyServerId))
                        throw new ServerProblem("server-mismatch");
                }
                try { await ValidateAsync(candidate); }
                catch (HttpRequestException ex) when (ex.StatusCode == System.Net.HttpStatusCode.Unauthorized)
                { throw new ServerProblem("login-credentials"); }
                var title = await ReadServerNameAsync(candidate, _cancellation!.Token);
                _cancellation.Token.ThrowIfCancellationRequested();
                store.SaveProfile(candidate, credentials, title);
            }
            return Result(Wire.ReplyAuthLogin(id, await SnapshotAsync()));
        }

        // WebResourceRequested runs on the UI thread. Read the vault and device
        // settings once per sign-in, not once per image on every tab change.
        internal Wire.HostSessionExpiredEvent? PendingExpiry()
        {
            var id = _artworkContext?.Session.LocalAccountId;
            return !string.IsNullOrEmpty(id) && _scope.Length > 0 && SessionRecovery.Shared.IsExpired(id)
                ? new Wire.HostSessionExpiredEvent { ServerId = id, Scope = _scope } : null;
        }

        private void BindArtwork(EmbySession? session)
        {
            _scope = session != null && Directory != null ? Guid.NewGuid().ToString("N") : "";
            _playbackInfo = null;
            _metadataTransport.ClearArtwork();
            _artworkContext = session == null ? null : (session, EmbyClientFactory.CreateOptions(session));
        }

        internal Task<(byte[] Bytes, string Mime)> GetArtworkAsync(string request)
        {
            var context = _artworkContext ?? throw new InvalidOperationException();
            var uri = new Uri(request);
            if (_scope.Length > 0)
            {
                var prefix = "/" + _scope + "/";
                if (!uri.AbsolutePath.StartsWith(prefix, StringComparison.Ordinal)) throw new InvalidOperationException();
                uri = new Uri(uri.GetLeftPart(UriPartial.Authority) + uri.PathAndQuery.Substring(prefix.Length - 1));
            }
            return _metadataTransport.ArtworkAsync(uri, context.Options, context.Session);
        }

        private async Task<NoiraWebBridgeResult> GetEmbyAsync(string id, JsonElement root)
        {
            var artworkSession = _artworkContext?.Session;
            var session = await _sessionStore.LoadAsync();
            if (session == null)
            {
                return Result(Error(id, "not-authenticated", "Sign in before requesting Emby data."));
            }

            var get = Wire.ReadGetPayload(root);
            if (!Matches(get.Scope)) return Result(Error(id, "stale-session", "Session has changed."));
            var path = get.Path;
            if (!EmbyWebPathPolicy.IsAllowed(session, path))
            {
                return Result(Error(id, "invalid-emby-path", "The requested Emby path is not allowed."));
            }

            var ticket = SessionRecovery.Shared.Capture(session.LocalAccountId);
            var pending = _metadataTransport.GetAsync(
                new Uri(session.ServerUrl.TrimEnd('/') + "/" + path),
                EmbyClientFactory.CreateOptions(session),
                session);
            if (ReferenceEquals(artworkSession, _artworkContext?.Session) &&
                PlaybackInfoHandoff.Capture(session, path, pending, Environment.TickCount64) is { } handoff)
                _playbackInfo = handoff;
            var response = await pending;
            // A late 401 from the old endpoint must not expire a freshly switched route.
            if (response.StatusCode == 401 && !ReferenceEquals(artworkSession, _artworkContext?.Session))
                return Result(Error(id, "stale-session", "Session has changed."));
#if DEBUG
            if (HarnessSession.LocalSeek && response.StatusCode >= 300)
                HarnessSession.Mark("metadata-http " + response.StatusCode);
#endif
            if (response.StatusCode == 401 && ReferenceEquals(artworkSession, _artworkContext?.Session))
            {
                if (Directory is { } store && session.LocalAccountId.Length > 0)
                {
                    var status = await SessionValidation.CheckAsync(ticket, session, store);
                    return Result(Error(id, SessionValidation.Error(status), "Unable to access this resource."));
                }
                BindArtwork(null);
            }
            var result = new Wire.NativeEmbyGetResult
            {
                Status = response.StatusCode, StatusText = response.ReasonPhrase, Body = response.Body,
                Timing = new Wire.Timing
                {
                    NetworkMs = Math.Round(response.NetworkDurationMilliseconds, 3),
                    BodyBytes = response.BodyLengthBytes
                }
            };
            return Result(Wire.ReplyEmbyGet(id, result));
        }

        private async Task<NoiraWebBridgeResult> SetUserDataAsync(string id, JsonElement root)
        {
            var session = await _sessionStore.LoadAsync();
            if (session == null)
            {
                return Result(Error(id, "not-authenticated", "Sign in before updating Emby data."));
            }

            if (!root.TryGetProperty("payload", out var payload) || payload.ValueKind != JsonValueKind.Object ||
                !payload.TryGetProperty("value", out var value) ||
                value.ValueKind is not (JsonValueKind.True or JsonValueKind.False))
                return Result(Error(id, "invalid-user-data", "Invalid item or flag."));
            var update = Wire.ReadUpdatePayload(root);
            if (!Matches(update.Scope)) return Result(Error(id, "stale-session", "Session has changed."));
            var itemId = update.ItemId;
            var field = update.Field;
            if (string.IsNullOrWhiteSpace(itemId) || itemId == "." || itemId == ".." ||
                (field != "favorite" && field != "played"))
                return Result(Error(id, "invalid-user-data", "Invalid item or flag."));

            var ticket = SessionRecovery.Shared.Capture(session.LocalAccountId);
            try
            {
                var data = await _metadataTransport.SetUserDataAsync(
                    EmbyClientFactory.CreateOptions(session), session, itemId, field, update.Value);
                if (field == "played" && _lastStop?.Stop.ItemId == itemId && SessionRecovery.Shared.IsCurrent(ticket))
                    _lastStop = null;
                var result = field == "favorite" ? new Wire.UpdateResult { Favorite = data.IsFavorite }
                    : new Wire.UpdateResult { Played = data.Played, StartPositionTicks = data.PlaybackPositionTicks };
                return Result(Wire.ReplyEmbySetUserData(id, result));
            }
            catch (HttpRequestException ex) when (ex.StatusCode == System.Net.HttpStatusCode.Unauthorized && Directory != null)
            {
                var status = await SessionValidation.CheckAsync(ticket, session, Directory!);
                return Result(Error(id, SessionValidation.Error(status), "Unable to update this resource."));
            }
        }

        private NoiraWebBridgeResult CreatePlaybackResult(string id, JsonElement root)
        {
            var play = Wire.ReadPlayPayload(root);
            var itemId = play.ItemId;
            if (string.IsNullOrWhiteSpace(itemId) || play.PlaybackId?.Length > 64 ||
                (play.RequireMediaSource == true && string.IsNullOrWhiteSpace(play.MediaSourceId)))
            {
                return Result(Error(id, "invalid-playback-request", "Playback requires an item id."));
            }

            var request = new PlaybackLaunchRequest(
                itemId,
                play.ItemName ?? "",
                play.StartPositionTicks ?? 0,
                play.MediaSourceId ?? "",
                play.RuntimeTicks ?? 0,
                audioStreamIndex: play.AudioStreamIndex >= 0 ? play.AudioStreamIndex : null,
                subtitleStreamIndex: play.SubtitleStreamIndex >= -1 ? play.SubtitleStreamIndex : null,
                subtitleLanguage: play.SubtitleLanguage ?? "",
                playbackId: play.PlaybackId,
                preview: PlaybackPreview.FromVersions(play.Versions),
                playbackInfo: _playbackInfo,
                requireMediaSource: play.RequireMediaSource == true);
            _playbackInfo = null;
            return new NoiraWebBridgeResult(
                Wire.ReplyPlaybackNativePlayItem(id, new Wire.PlayResult { Started = true }),
                request,
                Error(
                    id,
                    "playback-navigation-failed",
                    "The native playback page could not be opened."));
        }

        private static string HomeEvidencePath => Path.Combine(
            Windows.Storage.ApplicationData.Current.LocalFolder.Path, "home-page-evidence.json");
        private static bool HomeEvidenceRequested => File.Exists(HomeEvidencePath + ".requested");

        private bool Matches(string? scope) => Directory == null ||
            (_scope.Length != 0 && _scope == scope && _artworkContext != null);

        private Wire.BootstrapResult CreateBootstrap(EmbySession? session)
        {
            var xbox = Windows.System.Profile.AnalyticsInfo.VersionInfo.DeviceFamily == "Windows.Xbox";
            var result = new Wire.BootstrapResult
            {
                Language = AppLanguage.Current, IsXbox = xbox,
                ReportHome = HomeEvidenceRequested ? true : null,
                Session = session == null ? null : new Wire.SessionBootstrap
                {
                    ServerUrl = session.ServerUrl, UserId = session.UserId,
                    UserName = session.UserName, NativeTransport = true, Scope = _scope.Length == 0 ? null : _scope
                }
            };
            Directory?.Describe(result);
            PlaybackEvents.Current?.Session(session);
            if (session != null && result.Session != null && _lastStop is { } saved)
            {
                if (saved.Account == session.LocalAccountId && saved.User == session.UserId)
                    result.Session.LocalStop = saved.Stop;
                else _lastStop = null;
            }
            return result;
        }

        private static string ReadString(JsonElement root, string propertyName)
        {
            return root.TryGetProperty(propertyName, out var value) && value.ValueKind == JsonValueKind.String
                ? value.GetString() ?? ""
                : "";
        }

        private static NoiraWebBridgeResult Result(string responseJson)
        {
            return new NoiraWebBridgeResult(responseJson);
        }

        private static string Error(string id, string code, string message) =>
            JsonSerializer.Serialize(new Wire.ErrorResponse
            {
                Id = id,
                Error = new Wire.Failure { Code = code, Message = message }
            }, BridgeJson.Default.ErrorResponse);
    }
}
