using System;
using System.Diagnostics;
using System.Net;
using System.Net.Http;
using System.Net.Http.Headers;
using System.Text;
using System.Threading;
using System.Threading.Tasks;

namespace NoiraPlayer.Core.Emby
{
    public sealed class EmbyMetadataTransport : IDisposable
    {
        private readonly HttpClient _httpClient;
        private readonly ArtworkCache _artwork = new();
        private readonly bool _disposeHttpClient;
        private bool _disposed;

        public EmbyMetadataTransport(HttpClient httpClient, bool disposeHttpClient)
        {
            _httpClient = httpClient ?? throw new ArgumentNullException(nameof(httpClient));
            _disposeHttpClient = disposeHttpClient;
        }

        public static EmbyMetadataTransport CreateDefault()
        {
            var handler = new SocketsHttpHandler
            {
                AllowAutoRedirect = false,
                UseCookies = false,
                AutomaticDecompression = DecompressionMethods.GZip |
                    DecompressionMethods.Deflate |
                    DecompressionMethods.Brotli,
                PooledConnectionLifetime = TimeSpan.FromMinutes(5),
                PooledConnectionIdleTimeout = TimeSpan.FromMinutes(2)
            };
            var httpClient = new HttpClient(handler)
            {
                Timeout = EmbyRequestTimeoutPolicy.InteractiveRequestTimeout,
                DefaultRequestVersion = HttpVersion.Version20,
                DefaultVersionPolicy = HttpVersionPolicy.RequestVersionOrLower
            };
            return new EmbyMetadataTransport(httpClient, disposeHttpClient: true);
        }

        public async Task<EmbyMetadataResponse> GetAsync(
            Uri requestUri,
            EmbyClientOptions options,
            EmbySession session,
            CancellationToken cancellationToken = default)
        {
            ObjectDisposedException.ThrowIf(_disposed, this);
            ArgumentNullException.ThrowIfNull(requestUri);
            ArgumentNullException.ThrowIfNull(options);
            ArgumentNullException.ThrowIfNull(session);
            ValidateRequestUri(requestUri, session);

            using var request = new HttpRequestMessage(HttpMethod.Get, requestUri);
            request.Headers.Accept.Add(new MediaTypeWithQualityHeaderValue("application/json"));
            EmbyAuthorization.Apply(request, options, session);

            var startedAt = Stopwatch.GetTimestamp();
            using var deadline = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
            deadline.CancelAfter(EmbyRequestTimeoutPolicy.InteractiveRequestTimeout);
            using var response = await _httpClient.SendAsync(
                request,
                HttpCompletionOption.ResponseHeadersRead,
                deadline.Token).ConfigureAwait(false);
            if (EmbyResponse.IsParentalControl(response)) throw new ParentalControlException();
            await response.Content.LoadIntoBufferAsync(16 * 1024 * 1024, deadline.Token).ConfigureAwait(false);
            var body = await response.Content.ReadAsStringAsync(deadline.Token).ConfigureAwait(false);
            var elapsed = Stopwatch.GetElapsedTime(startedAt);
            var bodyLengthBytes = response.Content.Headers.ContentLength ?? Encoding.UTF8.GetByteCount(body);

            return new EmbyMetadataResponse(
                (int)response.StatusCode,
                response.ReasonPhrase ?? "",
                body,
                elapsed.TotalMilliseconds,
                bodyLengthBytes);
        }

        public void ClearArtwork() => _artwork.Clear();

        public async Task<(byte[] Bytes, string Mime)> ArtworkAsync(Uri uri, EmbyClientOptions options, EmbySession session)
        {
            ObjectDisposedException.ThrowIf(_disposed, this);
            var parts = uri.AbsolutePath.Split('/');
            if (uri.GetLeftPart(UriPartial.Authority) != "https://art.noira.local" ||
                parts.Length != 5 || parts[1] != "Items" || parts[3] != "Images" ||
                parts[4] is not ("Primary" or "Thumb" or "Backdrop" or "Banner") ||
                parts[2].Length is 0 or > 128 ||
                !System.Linq.Enumerable.All(parts[2], c => char.IsAsciiLetterOrDigit(c) || c is '-' or '_') ||
                uri.Query is not ("?maxWidth=480&quality=90" or "?maxWidth=1440&quality=90"))
                throw new ArgumentException("Invalid artwork request.");
            var target = new Uri(session.ServerUrl.TrimEnd('/') + uri.PathAndQuery);
            ValidateRequestUri(target, session);
            return await _artwork.GetAsync(session, uri.PathAndQuery,
                () => FetchArtworkAsync(target, options, session)).ConfigureAwait(false);
        }

        private async Task<(byte[] Bytes, string Mime)> FetchArtworkAsync(Uri target, EmbyClientOptions options, EmbySession session)
        {
            using var request = new HttpRequestMessage(HttpMethod.Get, target);
            EmbyAuthorization.Apply(request, options, session);
            using var deadline = new CancellationTokenSource(EmbyRequestTimeoutPolicy.InteractiveRequestTimeout);
            using var response = await _httpClient.SendAsync(request, HttpCompletionOption.ResponseHeadersRead,
                deadline.Token).ConfigureAwait(false);
            EmbyResponse.EnsureSuccess(response);
            var mime = response.Content.Headers.ContentType?.MediaType?.ToLowerInvariant();
            if (mime is not ("image/jpeg" or "image/png" or "image/webp" or "image/avif" or "image/gif"))
                throw new System.IO.InvalidDataException("Invalid artwork format.");
            await response.Content.LoadIntoBufferAsync(8 * 1024 * 1024, deadline.Token).ConfigureAwait(false);
            return (await response.Content.ReadAsByteArrayAsync(deadline.Token).ConfigureAwait(false), mime);
        }

        public Task<EmbyUserData> SetUserDataAsync(
            EmbyClientOptions options, EmbySession session, string itemId, string field, bool value)
        {
            ObjectDisposedException.ThrowIf(_disposed, this);
            ValidateRequestUri(new Uri(options.ServerUrl.TrimEnd('/') + "/"), session);
            return EmbyApiClient.SendUserDataMutationAsync(_httpClient, options, session, itemId, field, value);
        }

        public void Dispose()
        {
            if (_disposed)
            {
                return;
            }

            _disposed = true;
            ClearArtwork();
            if (_disposeHttpClient)
            {
                _httpClient.Dispose();
            }
        }

        private static void ValidateRequestUri(Uri requestUri, EmbySession session)
        {
            if (!requestUri.IsAbsoluteUri ||
                (requestUri.Scheme != Uri.UriSchemeHttp && requestUri.Scheme != Uri.UriSchemeHttps) ||
                !Uri.TryCreate(session.ServerUrl.TrimEnd('/') + "/", UriKind.Absolute, out var serverBase) ||
                Uri.Compare(
                    requestUri,
                    serverBase,
                    UriComponents.SchemeAndServer,
                    UriFormat.SafeUnescaped,
                    StringComparison.OrdinalIgnoreCase) != 0 ||
                !requestUri.AbsolutePath.StartsWith(serverBase.AbsolutePath, StringComparison.Ordinal))
            {
                throw new ArgumentException(
                    "The metadata request URI must stay within the saved Emby server.",
                    nameof(requestUri));
            }
        }
    }

    public sealed class EmbyMetadataResponse
    {
        public EmbyMetadataResponse(
            int statusCode,
            string reasonPhrase,
            string body,
            double networkDurationMilliseconds,
            long bodyLengthBytes)
        {
            StatusCode = statusCode;
            ReasonPhrase = reasonPhrase ?? "";
            Body = body ?? "";
            NetworkDurationMilliseconds = networkDurationMilliseconds;
            BodyLengthBytes = bodyLengthBytes;
        }

        public int StatusCode { get; }
        public string ReasonPhrase { get; }
        public string Body { get; }
        public double NetworkDurationMilliseconds { get; }
        public long BodyLengthBytes { get; }
    }
}
