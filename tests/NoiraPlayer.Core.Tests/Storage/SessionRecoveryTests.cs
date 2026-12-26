using System;
using System.Linq;
using System.Net;
using System.Net.Http;
using System.Threading;
using System.Threading.Tasks;
using NoiraPlayer.App.Services;
using NoiraPlayer.App.Storage;
using NoiraPlayer.Core.Emby;
using Xunit;
using Result = NoiraPlayer.App.Storage.SessionRecovery.Result;

namespace NoiraPlayer.Core.Tests.Storage;

public sealed class SessionRecoveryTests
{
    [Fact]
    public async Task OverlapIsBoundByRequestTicketsNotByATimeWindow()
    {
        var recovery = new SessionRecovery();
        int probes = 0, expired = 0, signals = 0;
        recovery.Expired += _ => signals++;
        var gate = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var requests = Enumerable.Range(0, 10).Select(_ => recovery.Capture("A")).ToArray();
        Task<Result> Check(SessionRecovery.Ticket ticket) => recovery.VerifyAsync(ticket,
            () => { Interlocked.Increment(ref probes); return gate.Task; }, () => expired++);
        var waiting = requests.Take(9).Select(Check).ToArray();
        using var cancel = new CancellationTokenSource();
        var cancelled = waiting[0].WaitAsync(cancel.Token);
        cancel.Cancel();
        await Assert.ThrowsAnyAsync<OperationCanceledException>(() => cancelled);
        gate.SetResult();
        Assert.All(await Task.WhenAll(waiting), item => Assert.Equal(Result.Valid, item));
        Assert.Equal(Result.Valid, await Check(requests.Last()));
        Assert.Equal(1, probes);
        Assert.Equal(Result.Valid, await Check(recovery.Capture("A")));
        Assert.Equal(2, probes);
        Assert.Equal(0, expired + signals);
    }

    [Fact]
    public async Task OldProbeCannotExpireAReplacementEvenAfterSwitchingBack()
    {
        var recovery = new SessionRecovery();
        int mutations = 0, signals = 0;
        recovery.Expired += _ => signals++;
        var gate = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var first = recovery.Capture("A");
        var waiting = recovery.VerifyAsync(first, () => gate.Task, () => mutations++);
        recovery.Invalidate("A");
        var next = recovery.Capture("A");
        gate.SetException(new HttpRequestException(null, null, HttpStatusCode.Unauthorized));
        Assert.Equal(Result.Stale, await waiting);
        Assert.Equal(0, mutations + signals);
        Task<Result> Denied(SessionRecovery.Ticket ticket) => recovery.VerifyAsync(ticket,
            () => throw new HttpRequestException(null, null, HttpStatusCode.Unauthorized), () => mutations++);
        Assert.Equal(Result.Expired, await Denied(next));
        Assert.Equal(Result.Expired, await Denied(recovery.Capture("A")));
        Assert.Equal(1, mutations);
        Assert.Equal(1, signals);
        Assert.False(recovery.IsExpired("B"));
        recovery.Invalidate("A");
        Assert.Equal(Result.Expired, await Denied(recovery.Capture("A")));
        Assert.Equal(2, mutations);
        Assert.Equal(2, signals);
    }

    [Theory]
    [InlineData("valid", "route-account-denied")]
    [InlineData("expired", "server-expired")]
    [InlineData("denied", "access-denied")]
    [InlineData("parental", "parental-control")]
    [InlineData("offline", "session-unavailable")]
    [InlineData("timeout", "session-timeout")]
    [InlineData("tls", "session-tls")]
    public async Task Ordinary_401_on_a_candidate_verifies_only_the_original_session(string scenario, string expected)
    {
        var recovery = new SessionRecovery();
        int requests = 0, probes = 0, expired = 0;
        Task<Result> Recheck() => recovery.VerifyAsync(recovery.Capture("A"), () =>
        {
            probes++;
            return scenario switch
            {
                "valid" => Task.CompletedTask,
                "expired" => throw new HttpRequestException(null, null, HttpStatusCode.Unauthorized),
                "denied" => throw new HttpRequestException(null, null, HttpStatusCode.Forbidden),
                "parental" => throw new ParentalControlException(),
                "timeout" => throw new TaskCanceledException(),
                "tls" => throw new HttpRequestException(HttpRequestError.SecureConnectionError),
                _ => throw new HttpRequestException()
            };
        }, () => expired++);
        var problem = await Assert.ThrowsAsync<ServerProblem>(() => SessionValidation.ValidateRouteAsync(() =>
        {
            requests++;
            throw new HttpRequestException(null, null, HttpStatusCode.Unauthorized);
        }, Recheck, default));
        Assert.Equal(expected, problem.Code);
        Assert.Equal(1, requests);
        Assert.Equal(1, probes);
        Assert.Equal(scenario == "expired" ? 1 : 0, expired);
    }

    [Fact]
    public async Task Candidate_errors_other_than_ordinary_401_do_not_probe_or_expire_the_original()
    {
        var probes = 0;
        async Task<string> Code(Exception error, bool playback = false)
        {
            var problem = await Assert.ThrowsAsync<ServerProblem>(() => SessionValidation.ValidateRouteAsync(
                () => throw error, () => { probes++; return Task.FromResult(Result.Expired); }, default, playback));
            return problem.Code;
        }
        Assert.Equal("access-denied", await Code(new HttpRequestException(null, null, HttpStatusCode.Forbidden)));
        Assert.Equal("parental-control", await Code(new ParentalControlException(), true));
        Assert.Equal("route-tls", await Code(new HttpRequestException(HttpRequestError.SecureConnectionError)));
        Assert.Equal("route-redirect", await Code(new HttpRequestException(null, null, HttpStatusCode.Redirect)));
        Assert.Equal("route-account", await Code(new System.Text.Json.JsonException()));
        Assert.Equal("route-playback-info", await Code(new System.Text.Json.JsonException(), true));
        Assert.Equal("route-account-timeout", await Code(new TaskCanceledException()));
        Assert.Equal("route-playback-timeout", await Code(new TaskCanceledException(), true));
        Assert.Equal(0, probes);
    }

    [Fact]
    public async Task RefusalAndTimeoutAreNotExpiry()
    {
        var recovery = new SessionRecovery();
        var mutations = 0;
        Task<Result> Check(Exception failure) => recovery.VerifyAsync(recovery.Capture("A"),
            () => throw failure, () => mutations++);
        Assert.Equal(Result.Restricted, await Check(new ParentalControlException()));
        Assert.Equal(Result.Forbidden, await Check(new HttpRequestException(null, null, HttpStatusCode.Forbidden)));
        Assert.Equal(Result.Timeout, await Check(new TaskCanceledException()));
        Assert.Equal(Result.TlsError, await Check(new HttpRequestException(HttpRequestError.SecureConnectionError)));
        Assert.Equal(Result.Unavailable, await Check(new HttpRequestException()));
        Assert.Equal(0, mutations);
        using var response = new HttpResponseMessage(HttpStatusCode.Unauthorized);
        Assert.False(EmbyResponse.IsParentalControl(response));
        response.Headers.Add("X-Application-Error-Code", "ParentalControl");
        Assert.True(EmbyResponse.IsParentalControl(response));
    }
}
