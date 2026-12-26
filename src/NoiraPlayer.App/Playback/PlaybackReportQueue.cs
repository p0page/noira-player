using System;
using System.Net;
using System.Net.Http;
using System.Threading.Tasks;
using NoiraPlayer.App.Services;

namespace NoiraPlayer.App.Playback
{
    // UI-thread producer. Frozen snapshots cross the async boundary, never a live player.
    internal sealed class PlaybackReportQueue
    {
        private long _revision;
        private readonly Action<string> _log;
        private readonly PlaybackEvents? _events;
        private bool _closed;
        // A retried item or committed route may have a new playback session
        // while an earlier stop is still in flight. Keep the receipts distinct.
        private sealed class StopReceipt
        {
            internal string Outcome = "unknown";
            internal long Open;
            internal void Complete(string outcome, PlaybackEvents? events)
            {
                Outcome = outcome;
                if (Open > 0 && outcome != "unknown")
                    events?.Emit(Open, outcome == "accepted" ? "stop-report accepted" : "stop-report failed");
            }
        }
        private StopReceipt _latest = new();
        internal void BeginSession() => _latest = new();
        internal long ObservedOpen => _latest.Open;

        // A new route may keep the same PlaySessionId. Only the final open
        // in that chain owns the POST, earlier opens have a continuation.
        internal void ObserveOpen(long open)
        {
            if (_latest.Open > 0) _events?.Emit(_latest.Open, "stop-continued " + open);
            _latest.Open = open;
        }
        internal Task Pending { get; private set; }

        internal PlaybackReportQueue(Action<string> log, Task previous, PlaybackEvents? events = null)
        {
            _log = log;
            _events = events;
            Pending = previous;
        }

        internal void Enqueue(Func<Task> send, bool progress = false, bool stop = false)
        {
            if (!_closed) Pending = SendAsync(Pending, send, progress, stop ? _latest : null, ++_revision);
        }

        private async Task SendAsync(Task previous, Func<Task> send, bool progress, StopReceipt? receipt, long revision)
        {
            await previous;
            for (int attempt = 0; !_closed && (!progress || revision == _revision); attempt++)
            {
                try
                {
                    await send();
                    if (receipt != null && !_closed) receipt.Complete("accepted", _events);
                    return;
                }
                // A name resolution failure precedes any POST. Never replay a possibly applied stop.
                catch (HttpRequestException error) when (attempt == 0 &&
                    error.HttpRequestError == HttpRequestError.NameResolutionError && revision == _revision)
                {
                    await Task.Delay(200);
                    if (revision != _revision) return;
                }
                catch (Exception error)
                {
                    var status = (error as HttpRequestException)?.StatusCode;
                    if (receipt != null && !_closed) receipt.Complete(status switch
                    {
                        HttpStatusCode.Unauthorized or HttpStatusCode.Forbidden => "denied",
                        >= HttpStatusCode.BadRequest and < HttpStatusCode.InternalServerError => "rejected",
                        _ => "unknown"
                    }, _events);
                    _log("Session report failed " + error.GetType().Name + " status=" + (int?)status);
                    return;
                }
            }
        }

        internal async Task<string> FinishAsync(IDisposable? client, int deadlineMs = 6500)
        {
            try
            {
                if (await Task.WhenAny(Pending, Task.Delay(deadlineMs)) != Pending)
                    _log("Session report deadline exceeded");
                return _latest.Outcome;
            }
            finally
            {
                _closed = true;
                client?.Dispose();
            }
        }
    }
}
