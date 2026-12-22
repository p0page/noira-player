using System;
using System.Net;
using System.Net.Http;
using System.Threading.Tasks;

namespace NoiraPlayer.App.Playback
{
    // UI-thread producer. Frozen snapshots cross the async boundary, never a live player.
    internal sealed class PlaybackReportQueue
    {
        private long _revision;
        private readonly Action<string> _log;
        private bool _closed;
        private string _stopOutcome = "unknown";
        internal Task Pending { get; private set; }

        internal PlaybackReportQueue(Action<string> log, Task previous)
        {
            _log = log;
            Pending = previous;
        }

        internal void Enqueue(Func<Task> send, bool progress = false, bool stop = false)
        {
            if (!_closed) Pending = SendAsync(Pending, send, progress, stop, ++_revision);
        }

        private async Task SendAsync(Task previous, Func<Task> send, bool progress, bool stop, long revision)
        {
            await previous;
            for (int attempt = 0; !_closed && (!progress || revision == _revision); attempt++)
            {
                try
                {
                    await send();
                    if (stop && !_closed) _stopOutcome = "accepted";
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
                    if (stop && !_closed) _stopOutcome = status switch
                    {
                        HttpStatusCode.Unauthorized or HttpStatusCode.Forbidden => "denied",
                        >= HttpStatusCode.BadRequest and < HttpStatusCode.InternalServerError => "rejected",
                        _ => "unknown"
                    };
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
                return _stopOutcome;
            }
            finally
            {
                _closed = true;
                client?.Dispose();
            }
        }
    }
}
