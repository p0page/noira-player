using System;
using System.Threading.Tasks;

namespace NoiraPlayer.App.Playback
{
    // One producer on the UI thread. Each queued callback owns a frozen request.
    internal sealed class PlaybackReportQueue
    {
        private long _revision;
        private readonly Action<string> _log;
        private bool _closed;
        internal Task Pending { get; private set; }

        internal PlaybackReportQueue(Action<string> log, Task previous)
        {
            _log = log;
            Pending = previous;
        }

        internal void Enqueue(Func<Task> send, bool progress = false)
        {
            if (!_closed) Pending = SendAsync(Pending, send, progress, ++_revision);
        }

        private async Task SendAsync(Task previous, Func<Task> send, bool progress, long revision)
        {
            try
            {
                await previous;
                if (_closed || (progress && revision != _revision)) return;
                await send();
            }
            catch (Exception error)
            {
                _log("Session report failed " + error.GetType().Name);
            }
        }

        internal async Task FinishAsync(IDisposable? client, int deadlineMs = 6500)
        {
            try { await Task.WhenAny(Pending, Task.Delay(deadlineMs)); }
            finally
            {
                _closed = true;
                client?.Dispose();
            }
        }
    }
}
