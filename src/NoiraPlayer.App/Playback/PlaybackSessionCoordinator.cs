using System;
using System.Threading.Tasks;
using NoiraPlayer.App.Navigation;
using NoiraPlayer.Core.Emby;
using NoiraPlayer.Core.Playback;

namespace NoiraPlayer.App.Playback
{
    // UI-thread owner. The Core orchestrator still owns all playback decisions.
    internal sealed class PlaybackSessionCoordinator
    {
        private readonly PlaybackOrchestrator _orchestrator;
        private readonly PlaybackReportQueue _reports;
        private readonly Func<long> _position;
        private EmbyApiClient? _embyClient;
        private EmbySession? _session;
        private PlaybackSessionRequest? _lastPlaybackSessionRequest;
        private bool _stopQueued;
        private bool _started;
        private long _lastPosition;
        internal PlaybackSessionRequest? ReturnProgress { get; private set; }
        internal bool Completed { get; private set; }
        internal bool Leaving { get; private set; }
        internal bool Busy { get; private set; }
        internal long Generation { get; private set; }
        internal Task Pending => _reports.Pending;

        internal PlaybackSessionCoordinator(PlaybackOrchestrator orchestrator, Func<long> position,
            PlaybackReportQueue reports)
        {
            _orchestrator = orchestrator;
            _position = position;
            _reports = reports;
        }

        internal void Bind(EmbyApiClient client, EmbySession session)
        {
            _embyClient = client;
            _session = session;
        }

        internal bool TryEnter()
        {
            if (Busy || Leaving) return false;
            Busy = true;
            return true;
        }

        internal void Exit() => Busy = false;

        internal bool BeginTeardown()
        {
            if (Leaving) return false;
            Leaving = true;
            Generation++;
            return true;
        }

        private PlaybackLaunchRequest? _retry;
        internal bool CanRetry => _retry != null && !Leaving && _orchestrator.CurrentDescriptor == null;

        internal void PrepareItem(PlaybackLaunchRequest request)
        {
            _retry = request.ForRetry(request.StartPositionTicks);
            Observe(request.StartPositionTicks, confirmed: true);
        }

        // The backend clears its descriptor before delivering Failed. Cache only
        // the selected IDs while they are still known, not the media URLs.
        internal void RememberSelection(PlaybackDescriptor descriptor)
        {
            if (_retry != null && _retry.ItemId == descriptor.ItemId)
                _retry = _retry.ForRetry(_lastPosition, descriptor);
        }

        internal PlaybackLaunchRequest? RecoveryRequest => _retry?.ForRetry(CurrentPosition());

        internal PlaybackLaunchRequest? PrepareRetry(string? sourceId = null)
        {
            if (!Busy || !CanRetry) return null;
            QueuePlaybackStop();
            Generation++; // Ignore queued terminal callbacks during the new PlaybackInfo request.
            if (sourceId != null) _retry = _retry!.WithSource(sourceId);
            return _retry!.ForRetry(_lastPosition);
        }

        internal void BeginOpen(long startTicks = 0)
        {
            Generation++;
            _lastPlaybackSessionRequest = null;
            _stopQueued = false;
            _started = false;
            Completed = false;
            _lastPosition = startTicks;
        }

        internal void Observe(long ticks, bool confirmed = false)
        {
            if (ticks > 0 || (confirmed && ticks == 0)) _lastPosition = ticks;
        }

        internal long CurrentPosition()
        {
            if (_orchestrator.CurrentDescriptor != null) Observe(_position());
            return _lastPosition;
        }

        internal async Task PauseAsync()
        {
            await _orchestrator.PauseAsync();
            ReportProgress(PlaybackProgressEvent.Pause);
        }

        internal async Task ResumeAsync()
        {
            await _orchestrator.ResumeAsync();
            ReportProgress(PlaybackProgressEvent.Unpause);
        }

        internal async Task SeekAsync(long position)
        {
            var generation = Generation;
            await _orchestrator.SeekAsync(position);
            if (generation != Generation || _orchestrator.CurrentDescriptor == null) return;
            // A seek request isn't a clock reading. Only publish the backend's actual position.
            Observe(_position(), confirmed: position == 0);
            ReportProgress(PlaybackProgressEvent.TimeUpdate, critical: true);
        }

        internal void Terminal(bool ended)
        {
            if (Leaving || !_started || _stopQueued) return;
            Completed = ended;
            QueuePlaybackStop();
        }

        // Snapshot immediately, serialize HTTP in the background. In particular
        // a late pause report must never overtake resume or the final stop.
        internal void ReportProgress(PlaybackProgressEvent eventName, bool critical = false)
        {
            if (Leaving || _embyClient == null || _session == null || _stopQueued ||
                _orchestrator.CurrentDescriptor == null) return;
            try
            {
                var progress = _orchestrator.CreateProgressRequest(eventName);
                Observe(progress.PositionTicks);
                progress.PositionTicks = _lastPosition;
                _lastPlaybackSessionRequest = CloneSessionRequest(progress);
                if (Storage.SessionRecovery.Shared.IsExpired(_session.LocalAccountId)) return;
                var client = _embyClient;
                var session = _session;
                _reports.Enqueue(() => client.ReportProgressAsync(session, progress),
                    progress: !critical && eventName == PlaybackProgressEvent.TimeUpdate);
            }
            catch (InvalidOperationException) when (_orchestrator.CurrentDescriptor == null)
            {
                // Playback stopped between the timer tick and the snapshot.
            }
        }

        internal void QueuePlaybackStart()
        {
            var client = _embyClient;
            var session = _session;
            if (client == null || session == null || _orchestrator.CurrentDescriptor == null || Leaving) return;
            ReturnProgress = null;
            _started = true;
            var request = _orchestrator.CreateSessionRequest();
            Observe(request.PositionTicks);
            request.PositionTicks = _lastPosition;
            _lastPlaybackSessionRequest = CloneSessionRequest(request);
            _reports.Enqueue(() => client.ReportPlaybackStartAsync(session, request));
        }

        internal void QueuePlaybackStop(PlaybackSessionRequest? stoppedRequest = null)
        {
            var client = _embyClient;
            var session = _session;
            if (!_started || _stopQueued || client == null || session == null) return;
            var request = stoppedRequest ?? CreateStoppedSessionRequest();
            if (request == null) return;
            _stopQueued = true;
            ReturnProgress = CloneSessionRequest(request);
            if (Storage.SessionRecovery.Shared.IsExpired(session.LocalAccountId)) return;
            _reports.Enqueue(() => client.ReportPlaybackStoppedAsync(session, request), stop: true);
        }

        internal PlaybackSessionRequest? CreateStoppedSessionRequest()
        {
            PlaybackSessionRequest? request = null;
            if (_orchestrator.CurrentDescriptor != null)
            {
                request = _orchestrator.CreateSessionRequest();
            }
            else if (_lastPlaybackSessionRequest != null)
            {
                request = CloneSessionRequest(_lastPlaybackSessionRequest);
            }

            if (request == null)
            {
                return null;
            }

            request.PositionTicks = CurrentPosition();
            request.IsPaused = false;
            _lastPlaybackSessionRequest = CloneSessionRequest(request);
            return request;
        }

        private static PlaybackSessionRequest CloneSessionRequest(PlaybackSessionRequest request)
        {
            return new PlaybackSessionRequest
            {
                ItemId = request.ItemId,
                MediaSourceId = request.MediaSourceId,
                PlaySessionId = request.PlaySessionId,
                PositionTicks = request.PositionTicks,
                IsPaused = request.IsPaused,
                PlayMethod = request.PlayMethod,
                AudioStreamIndex = request.AudioStreamIndex,
                SubtitleStreamIndex = request.SubtitleStreamIndex
            };
        }

    }
}
