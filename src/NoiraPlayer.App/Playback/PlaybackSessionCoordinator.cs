using System;
using System.Threading;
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
        // Commands enter and leave on the UI thread. A route can interrupt an open,
        // but must never touch the player while that command is still unwinding.
        private TaskCompletionSource? _command;
        private CancellationTokenSource? _open;
        private long _routeIntent;
        private bool _waitingForRoute;
        private bool _switching;
        internal bool SwitchingRoute => _switching || _waitingForRoute;
        internal bool Busy => _command != null || _waitingForRoute;
        internal CancellationToken OpenToken { get; private set; }
        internal Task CommandFinished => _command?.Task ?? Task.CompletedTask;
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

        internal bool TryEnter(bool opening = false)
        {
            if (Busy || Leaving) return false;
            _command = new(TaskCreationOptions.RunContinuationsAsynchronously);
            if (opening)
            {
                _open = new();
                OpenToken = _open.Token;
            }
            return true;
        }

        internal async Task<bool> EnterRouteAsync()
        {
            if (Leaving) return false;
            var intent = ++_routeIntent;
            _waitingForRoute = true;
            var previous = CommandFinished;
            if (_open is { IsCancellationRequested: false })
            {
                Generation++;
                _open.Cancel();
            }
            await previous;
            if (Leaving || intent != _routeIntent) return false;
            _waitingForRoute = false;
            _switching = TryEnter(opening: true);
            return _switching;
        }

        internal void Exit()
        {
            var done = _command;
            _switching = false;
            if (_open?.IsCancellationRequested == true) Generation++;
            OpenToken = default;
            _open?.Dispose();
            _open = null;
            _command = null;
            done?.TrySetResult();
        }

        internal bool BeginTeardown()
        {
            if (Leaving) return false;
            Leaving = true;
            Generation++;
            _waitingForRoute = false;
            _open?.Cancel();
            return true;
        }

        // A later route choice can supersede an uncommitted stream. Keep the
        // last committed source and stop receipt until we commit or roll back.
        internal sealed record RouteSnapshot(PlaybackDescriptor? Original, long Position, bool Paused,
            PlaybackSessionRequest? Stop);

        internal RouteSnapshot? PendingRoute { get; private set; }
        internal RouteSnapshot BeginRouteOpen()
        {
            if (PendingRoute != null) return PendingRoute;
            var stop = CreateStoppedSessionRequest();
            Generation++;
            return PendingRoute = new(_orchestrator.CurrentDescriptor, stop?.PositionTicks ?? CurrentPosition(),
                _orchestrator.State == PlaybackState.Paused, stop);
        }

        internal void SuspendRoute()
        {
            if (PendingRoute is { Paused: false } pending)
                PendingRoute = pending with { Paused = true };
        }

        internal async Task<PlaybackDescriptor> ConfirmRouteOpenAsync(string sourceId)
        {
            OpenToken.ThrowIfCancellationRequested();
            if (PendingRoute == null) throw new InvalidOperationException("No pending route.");
            if (PendingRoute.Paused && _orchestrator.State == PlaybackState.Playing)
                await _orchestrator.PauseAsync();
            OpenToken.ThrowIfCancellationRequested();
            if (_orchestrator.CurrentDescriptor is not { } opened ||
                _orchestrator.State != (PendingRoute.Paused ? PlaybackState.Paused : PlaybackState.Playing) ||
                (sourceId.Length > 0 && opened.MediaSource.Id != sourceId))
                throw new InvalidOperationException("The requested route is not ready.");
            return opened;
        }

        // A cancelled restore still belongs to the next route intent. Only a
        // completed restore or a definite failure may release the snapshot.
        internal async Task RestoreRouteAsync(bool suspended)
        {
            if (PendingRoute is not { } previous) return;
            var token = OpenToken;
            try
            {
                if (previous.Original is { } original)
                {
                    if (suspended) SuspendRoute();
                    await _orchestrator.ReopenRouteAsync(original, original.AvailableSources,
                        previous.Position, previous.Paused, token);
                    await ConfirmRouteOpenAsync(original.MediaSource.Id);
                }
                else
                    await _orchestrator.StopAsync();
                token.ThrowIfCancellationRequested();
            }
            catch
            {
                if (!token.IsCancellationRequested)
                {
                    try
                    {
                        // Reopening may succeed but restoring the pause can fail.
                        // A live descriptor here would keep playing behind the error and disable retry.
                        if (_orchestrator.CurrentDescriptor != null) await _orchestrator.StopAsync();
                    }
                    finally
                    {
                        if (!token.IsCancellationRequested)
                        {
                            QueuePlaybackStop(previous.Stop);
                            EndRouteOpen();
                        }
                    }
                }
                throw;
            }
            EndRouteOpen();
        }

        // A version can have its own PlaySessionId even on the same address.
        // Stop the old session on its original client before binding the new one.
        internal void CommitRouteOpen(PlaybackDescriptor opened,
            (EmbyApiClient Client, EmbySession Session)? destination = null)
        {
            var previous = PendingRoute ?? throw new InvalidOperationException("No pending route.");
            var changed = !_started || previous.Original == null ||
                previous.Original.MediaSource.PlaySessionId != opened.MediaSource.PlaySessionId;
            EndRouteOpen();
            if (changed)
            {
                QueuePlaybackStop(previous.Stop);
                BeginOpen(opened.StartPositionTicks);
            }
            if (destination is { } next) Bind(next.Client, next.Session);
            Observe(opened.StartPositionTicks, confirmed: true);
            RememberSelection(opened);
            if (changed) QueuePlaybackStart();
            else ReportProgress(PlaybackProgressEvent.QualityChange);
        }

        private void EndRouteOpen()
        {
            Generation++;
            PendingRoute = null;
        }

        private PlaybackLaunchRequest? _retry;
        internal bool CanRetry => _retry != null && !Completed && !Leaving && _orchestrator.CurrentDescriptor == null;

        internal void PrepareItem(PlaybackLaunchRequest request)
        {
            _retry = request.ForRetry(request.StartPositionTicks);
            Observe(request.StartPositionTicks, confirmed: true);
        }

        // The backend clears its descriptor before delivering Failed. Cache only
        // the selected IDs while they are still known, not the media URLs.
        internal void RememberSelection(PlaybackDescriptor descriptor)
        {
            if (PendingRoute == null && _retry != null && _retry.ItemId == descriptor.ItemId)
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
            if (PendingRoute != null) return;
            if (ticks > 0 || (confirmed && ticks == 0)) _lastPosition = ticks;
        }

        internal long CurrentPosition()
        {
            if (PendingRoute != null) return PendingRoute.Position;
            if (_orchestrator.CurrentDescriptor != null) Observe(_position());
            return _lastPosition;
        }

        internal async Task PauseAsync()
        {
            var generation = Generation;
            await _orchestrator.PauseAsync();
            if (generation == Generation) ReportProgress(PlaybackProgressEvent.Pause);
        }

        internal async Task ResumeAsync()
        {
            var generation = Generation;
            await _orchestrator.ResumeAsync();
            if (generation == Generation) ReportProgress(PlaybackProgressEvent.Unpause);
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
            if (Leaving || PendingRoute != null || !_started || _stopQueued) return;
            Completed = ended;
            QueuePlaybackStop();
        }

        // Snapshot immediately, serialize HTTP in the background. In particular
        // a late pause report must never overtake resume or the final stop.
        internal void ReportProgress(PlaybackProgressEvent eventName, bool critical = false)
        {
            if (Leaving || PendingRoute != null || !_started || _embyClient == null || _session == null || _stopQueued ||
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
            if (PendingRoute != null || client == null || session == null || _orchestrator.CurrentDescriptor == null || Leaving) return;
            _reports.BeginSession();
            ReturnProgress = null;
            _started = true;
            var request = _orchestrator.CreateSessionRequest();
            Observe(request.PositionTicks);
            request.PositionTicks = _lastPosition;
            _lastPlaybackSessionRequest = CloneSessionRequest(request);
            if (!Storage.SessionRecovery.Shared.IsExpired(session.LocalAccountId))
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
            if (PendingRoute != null) return PendingRoute.Stop;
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
