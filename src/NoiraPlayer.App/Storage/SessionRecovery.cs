using System;
using System.Collections.Generic;
using System.Net;
using System.Net.Http;
using System.Threading.Tasks;
using NoiraPlayer.Core.Emby;

namespace NoiraPlayer.App.Storage;

// Capture before sending. Each ticket owns a reference to one round; late
// replies can share its completed result but cannot start a second probe.
internal sealed class SessionRecovery
{
    internal enum Result { Valid, Expired, Restricted, Forbidden, Timeout, TlsError, Unavailable, Stale }

    internal sealed class Round
    {
        internal Task<Result>? Pending;
    }

    internal sealed class Epoch
    {
        internal Round Current = new();
        internal bool Expired;
    }

    internal readonly record struct Ticket(string Id, Epoch Epoch, Round Round);
    private readonly Dictionary<string, Epoch> _accounts = new();
    private readonly object _sync = new();
    internal static readonly SessionRecovery Shared = new();
    internal event Action<string>? Expired;

    internal Ticket Capture(string id)
    {
        lock (_sync)
        {
            if (!_accounts.TryGetValue(id, out var epoch)) _accounts[id] = epoch = new();
            return new(id, epoch, epoch.Current);
        }
    }

    internal void Invalidate(string id)
    {
        lock (_sync) _accounts.Remove(id);
    }

    internal bool IsExpired(string id)
    {
        lock (_sync) return _accounts.TryGetValue(id, out var epoch) && epoch.Expired;
    }

    internal bool IsCurrent(Ticket ticket)
    {
        lock (_sync) return _accounts.TryGetValue(ticket.Id, out var current) && current == ticket.Epoch;
    }

    internal Task<Result> VerifyAsync(Ticket ticket, Func<Task> verify, Action expire)
    {
        TaskCompletionSource<Result> completion;
        lock (_sync)
        {
            if (!IsCurrent(ticket)) return Task.FromResult(Result.Stale);
            if (ticket.Epoch.Expired) return Task.FromResult(Result.Expired);
            if (ticket.Round.Pending != null) return ticket.Round.Pending;
            completion = new(TaskCreationOptions.RunContinuationsAsynchronously);
            ticket.Round.Pending = completion.Task;
        }
        _ = CompleteAsync(ticket, verify, expire, completion);
        return completion.Task;
    }

    private async Task CompleteAsync(Ticket ticket, Func<Task> verify, Action expire,
        TaskCompletionSource<Result> completion)
    {
        Result result;
        try { await verify(); result = Result.Valid; }
        catch (ParentalControlException) { result = Result.Restricted; }
        catch (HttpRequestException ex) when (ex.StatusCode == HttpStatusCode.Unauthorized)
        { result = Result.Expired; }
        catch (HttpRequestException ex) when (ex.StatusCode == HttpStatusCode.Forbidden)
        { result = Result.Forbidden; }
        catch (OperationCanceledException) { result = Result.Timeout; }
        catch (HttpRequestException ex) when (ex.HttpRequestError == HttpRequestError.SecureConnectionError)
        { result = Result.TlsError; }
        catch (Exception) { result = Result.Unavailable; }

        // No lock around I/O, persistence or UI callbacks. The store rechecks
        // the ticket under its own catalog lock before marking the account.
        if (result == Result.Expired && IsCurrent(ticket))
        {
            try { expire(); }
            catch (Exception) { result = Result.Unavailable; }
        }
        lock (_sync)
        {
            if (!IsCurrent(ticket)) result = Result.Stale;
            else if (result == Result.Expired) ticket.Epoch.Expired = true;
            else ticket.Epoch.Current = new();
        }
        completion.TrySetResult(result);
        if (result == Result.Expired) Expired?.Invoke(ticket.Id);
    }
}
