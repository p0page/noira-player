using System;
using System.Net;
using System.Net.Http;
using System.Threading;
using System.Threading.Tasks;
using NoiraPlayer.App.Storage;
using NoiraPlayer.Core.Emby;

namespace NoiraPlayer.App.Services;

internal static class SessionValidation
{
    internal static Task<SessionRecovery.Result> CheckAsync(SessionRecovery.Ticket ticket, EmbySession original,
        ApplicationDataSessionStore store) =>
        SessionRecovery.Shared.VerifyAsync(ticket, async () =>
        {
            using var http = EmbyClientFactory.CreateValidationClient();
            await EmbyClientFactory.Create(http, original).GetUserViewsAsync(original, default, requireItems: true);
        }, () => store.ExpireIfCurrent(ticket, original));

    // Only an ordinary 401 on the candidate warrants a probe of the original
    // address. Never replay the failed request or cancel another caller's probe.
    internal static async Task ValidateRouteAsync(Func<Task> request, Func<Task<SessionRecovery.Result>> verifyOriginal,
        CancellationToken cancellation, bool playbackInfo = false)
    {
        cancellation.ThrowIfCancellationRequested();
        try { await request(); }
        catch (OperationCanceledException) when (!cancellation.IsCancellationRequested)
        { throw new ServerProblem(playbackInfo ? "route-playback-timeout" : "route-account-timeout"); }
        catch (ParentalControlException) { throw new ServerProblem("parental-control"); }
        catch (HttpRequestException ex) when (ex.StatusCode == HttpStatusCode.Unauthorized)
        {
            cancellation.ThrowIfCancellationRequested();
            var result = await verifyOriginal().WaitAsync(cancellation);
            throw new ServerProblem(Error(result, route: true));
        }
        catch (HttpRequestException ex) when (ex.StatusCode == HttpStatusCode.Forbidden)
        { throw new ServerProblem("access-denied"); }
        catch (HttpRequestException ex) when ((int?)ex.StatusCode is >= 300 and < 400)
        { throw new ServerProblem("route-redirect"); }
        catch (HttpRequestException ex) when (ex.HttpRequestError == HttpRequestError.SecureConnectionError)
        { throw new ServerProblem("route-tls"); }
        catch (Exception ex) when (ex is HttpRequestException or System.Text.Json.JsonException)
        { throw new ServerProblem(playbackInfo ? "route-playback-info" : "route-account"); }
        cancellation.ThrowIfCancellationRequested();
    }

    internal static string Error(SessionRecovery.Result result, bool route = false) => result switch
    {
        SessionRecovery.Result.Expired => "server-expired",
        SessionRecovery.Result.Stale => "stale-session",
        SessionRecovery.Result.Restricted => "parental-control",
        SessionRecovery.Result.Timeout => "session-timeout",
        SessionRecovery.Result.TlsError => "session-tls",
        SessionRecovery.Result.Unavailable => "session-unavailable",
        SessionRecovery.Result.Valid when route => "route-account-denied",
        _ => "access-denied"
    };
}

// This client is only for authenticated Emby API calls. Neither CDN errors nor
// the validation probe itself go through it. Never wait for UI or replay a write.
internal sealed class PlaybackSessionHandler(Func<EmbySession?> current, ApplicationDataSessionStore store)
    : DelegatingHandler(new HttpClientHandler { AllowAutoRedirect = false })
{
    protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken token)
    {
        var session = current();
        if (session == null || string.IsNullOrEmpty(session.LocalAccountId) || request.RequestUri == null ||
            !new Uri(session.ServerUrl.TrimEnd('/') + "/").IsBaseOf(request.RequestUri))
            return await base.SendAsync(request, token).ConfigureAwait(false);

        var ticket = SessionRecovery.Shared.Capture(session.LocalAccountId);
        var response = await base.SendAsync(request, token).ConfigureAwait(false);
        if (response.StatusCode == HttpStatusCode.Unauthorized && !EmbyResponse.IsParentalControl(response)
            && !token.IsCancellationRequested && ReferenceEquals(session, current()))
            _ = SessionValidation.CheckAsync(ticket, session, store);
        return response;
    }
}
