using System;
using System.Globalization;
using NoiraPlayer.Core.Contracts;
using System.Text.Json;
using System.Threading.Tasks;
using NoiraPlayer.App.Navigation;
using NoiraPlayer.App.Services;
using NoiraPlayer.App.Storage;
using NoiraPlayer.App.ViewModels;
using NoiraPlayer.Core.Emby;
using NoiraPlayer.Core.Storage;

namespace NoiraPlayer.App.Web
{
    internal readonly record struct EditorBounds(double X, double Y, double Width, double Height, double FontSize, string Placeholder);

    internal sealed class NoiraWebBridge
    {
        private readonly ISessionStore _sessionStore;
        private readonly EmbyMetadataTransport _metadataTransport;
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
            EmbyMetadataTransport metadataTransport)
        {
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
                        var saved = await _sessionStore.LoadAsync();
#if DEBUG
                        if (HarnessSession.Remote) HarnessSession.Mark(saved == null ? "session-missing" : "session-loaded");
#endif
                        BindArtwork(saved);
                        return Result(Ok(id, CreateBootstrapJson(saved)));

                    case Wire.SettingsLanguage:
                        AppLanguage.Set(Wire.ReadSettingsPayload(root).Language);
                        return Result(Ok(id, "{}"));

                    case Wire.AuthLogin:
                        return await LoginAsync(id, root);

                    case Wire.AuthEditField:
                    case Wire.SearchEditQuery:
                        if (EditTextField == null)
                            return Result(Error(id, "editor-unavailable", "The text editor is unavailable."));
                        var editor = Wire.ReadEditorPayload(root);
                        var field = ReadString(root, "type") == Wire.SearchEditQuery
                            ? "search" : editor.Field ?? "";
                        double Fraction(long? value) => Math.Clamp(value ?? 0, 0, 10000) / 10000d;
                        var bounds = new EditorBounds(Fraction(editor.X), Fraction(editor.Y), Fraction(editor.Width),
                            Fraction(editor.Height), Fraction(editor.FontSize), editor.Placeholder ?? "");
                        var value = await EditTextField(field, editor.Value, bounds);
                        return Result(Ok(id, JsonSerializer.Serialize(new Wire.EditorResult { Value = value }, BridgeJson.Default.EditorResult)));

                    case Wire.AuthLogout:
                        try { await _sessionStore.ClearAsync(); }
                        catch (Exception)
                        {
                            return Result(Error(id, "logout-incomplete", "Could not clear the saved sign-in."));
                        }
                        BindArtwork(null);
                        return Result(Ok(id, JsonSerializer.Serialize(new Wire.LogoutResult { SignedOut = true }, BridgeJson.Default.LogoutResult)));

                    case Wire.EmbyGet:
                        return await GetEmbyAsync(id, root);

                    case Wire.EmbySetUserData:
                        return await SetUserDataAsync(id, root);

                    case Wire.PlaybackNativePlayItem:
                        return CreatePlaybackResult(id, root);

                    default:
                        return Result(Error(id, "unknown-command", "Unknown bridge command."));
                }
            }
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

        private async Task<NoiraWebBridgeResult> LoginAsync(string id, JsonElement root)
        {
            var credentials = Wire.ReadLoginPayload(root);
            var server = credentials.ServerUrl;
            if (!ApplicationDataSessionStore.Allowed(server))
                return Result(Error(id, "login-tls", "Invalid server endpoint."));
            var login = new LoginViewModel(_sessionStore)
            {
                ServerUrl = server,
                UserName = credentials.Username,
                Password = credentials.Password
            };

            if (!await login.ConnectAsync())
            {
                return Result(Error(id, login.ErrorCode, login.Status));
            }

            var session = await _sessionStore.LoadAsync();
            BindArtwork(session);
            if (session == null)
            {
                return Result(Error(id, "session-unavailable", "Login succeeded, but the saved session is unavailable."));
            }

            return Result(Ok(id, CreateBootstrapJson(session)));
        }

        // WebResourceRequested runs on the UI thread. Read the vault and device
        // settings once per sign-in, not once per image on every tab change.
        private void BindArtwork(EmbySession? session)
        {
            _metadataTransport.ClearArtwork();
            _artworkContext = session == null ? null : (session, EmbyClientFactory.CreateOptions(session));
        }

        internal Task<(byte[] Bytes, string Mime)> GetArtworkAsync(string request)
        {
            var context = _artworkContext ?? throw new InvalidOperationException();
            return _metadataTransport.ArtworkAsync(new Uri(request), context.Options, context.Session);
        }

        private async Task<NoiraWebBridgeResult> GetEmbyAsync(string id, JsonElement root)
        {
            var artworkSession = _artworkContext?.Session;
            var session = await _sessionStore.LoadAsync();
            if (session == null)
            {
                return Result(Error(id, "not-authenticated", "Sign in before requesting Emby data."));
            }

            var path = Wire.ReadGetPayload(root).Path;
            if (!EmbyWebPathPolicy.IsAllowed(session, path))
            {
                return Result(Error(id, "invalid-emby-path", "The requested Emby path is not allowed."));
            }

            var response = await _metadataTransport.GetAsync(
                new Uri(session.ServerUrl.TrimEnd('/') + "/" + path),
                EmbyClientFactory.CreateOptions(session),
                session);
#if DEBUG
            if (HarnessSession.Remote && response.StatusCode >= 300)
                HarnessSession.Mark("metadata-http " + response.StatusCode);
#endif
            if (response.StatusCode == 401 && ReferenceEquals(artworkSession, _artworkContext?.Session))
                BindArtwork(null);
            var result = new Wire.NativeEmbyGetResult
            {
                Status = response.StatusCode, StatusText = response.ReasonPhrase, Body = response.Body,
                Timing = new Wire.Timing
                {
                    NetworkMs = Math.Round(response.NetworkDurationMilliseconds, 3),
                    BodyBytes = response.BodyLengthBytes
                }
            };
            return Result(Ok(id, JsonSerializer.Serialize(result, BridgeJson.Default.NativeEmbyGetResult)));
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
            var itemId = update.ItemId;
            var field = update.Field;
            if (string.IsNullOrWhiteSpace(itemId) || itemId == "." || itemId == ".." ||
                (field != "favorite" && field != "played"))
                return Result(Error(id, "invalid-user-data", "Invalid item or flag."));

            var data = await _metadataTransport.SetUserDataAsync(
                EmbyClientFactory.CreateOptions(session), session, itemId, field, update.Value);
            var result = field == "favorite" ? new Wire.UpdateResult { Favorite = data.IsFavorite }
                : new Wire.UpdateResult { Played = data.Played, StartPositionTicks = data.PlaybackPositionTicks };
            return Result(Ok(id, JsonSerializer.Serialize(result, BridgeJson.Default.UpdateResult)));
        }

        private static NoiraWebBridgeResult CreatePlaybackResult(string id, JsonElement root)
        {
            var play = Wire.ReadPlayPayload(root);
            var itemId = play.ItemId;
            if (string.IsNullOrWhiteSpace(itemId))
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
                subtitleLanguage: play.SubtitleLanguage ?? "");
            return new NoiraWebBridgeResult(
                Ok(id, JsonSerializer.Serialize(new Wire.PlayResult { Started = true }, BridgeJson.Default.PlayResult)),
                request,
                Error(
                    id,
                    "playback-navigation-failed",
                    "The native playback page could not be opened."));
        }

        private static string CreateBootstrapJson(EmbySession? session)
        {
            var xbox = Windows.System.Profile.AnalyticsInfo.VersionInfo.DeviceFamily == "Windows.Xbox";
            return JsonSerializer.Serialize(new Wire.BootstrapResult
            {
                Language = AppLanguage.Current, IsXbox = xbox,
                Session = session == null ? null : new Wire.SessionBootstrap
                {
                    ServerUrl = session.ServerUrl, UserId = session.UserId,
                    UserName = session.UserName, NativeTransport = true
                }
            }, BridgeJson.Default.BootstrapResult);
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

        private static string Ok(string id, string resultJson)
        {
            return "{\"id\":" + Quote(id) + ",\"ok\":true,\"result\":" + resultJson + "}";
        }

        private static string Error(string id, string code, string message)
        {
            return
                "{\"id\":" + Quote(id) +
                ",\"ok\":false,\"error\":{\"code\":" + Quote(code) +
                ",\"message\":" + Quote(message) + "}}";
        }

        private static string Quote(string value) => JsonSerializer.Serialize(value, BridgeJson.Default.String);
    }
}
