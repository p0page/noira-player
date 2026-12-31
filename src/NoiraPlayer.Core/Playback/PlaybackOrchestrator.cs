using System;
using System.Collections.Generic;
using System.Linq;
using System.Threading.Tasks;
using NoiraPlayer.Core.Emby;

namespace NoiraPlayer.Core.Playback
{
    public sealed class PlaybackOrchestrator
    {
        private readonly IPlaybackBackend _backend;
        // Async commands can finish after a terminal callback or a newer open.
        // Keep backend calls and event handlers outside this short commit lock.
        private readonly object _stateGate = new object();
        private readonly Queue<PlaybackStateChangedEventArgs> _notifications = new Queue<PlaybackStateChangedEventArgs>();
        private bool _notifying;
        private int _generation;
        private bool _backendOpening;
        private bool _subtitlesDisabled;
        private string _subtitleLanguage = SubtitleSelection.UiLanguage;
        private readonly Func<string, string, EmbyMediaStream, int?, Task<string>>? _loadSubtitle;

        public PlaybackOrchestrator(IPlaybackBackend backend,
            Func<string, string, EmbyMediaStream, int?, Task<string>>? loadSubtitle = null)
        {
            _loadSubtitle = loadSubtitle;
            _backend = backend ?? throw new ArgumentNullException(nameof(backend));
            _backend.StateChanged += Backend_OnStateChanged;
        }

        public PlaybackState State { get; private set; } = PlaybackState.Stopped;

        public EmbyMediaSource? CurrentMediaSource => CurrentDescriptor?.MediaSource;

        public PlaybackDescriptor? CurrentDescriptor { get; private set; }

        public long CurrentDurationTicks => PlaybackTimelineDurationPolicy.Resolve(
            _backend.DurationTicks,
            CurrentMediaSource?.RunTimeTicks ?? 0,
            0);

        public event EventHandler<PlaybackStateChangedEventArgs>? StateChanged;

        public async Task StartAsync(
            string itemId,
            IReadOnlyList<EmbyMediaSource> sources,
            long resumeTicks,
            string preferredMediaSourceId = "",
            int? audioStreamIndex = null,
            int? subtitleStreamIndex = null,
            string subtitleLanguage = SubtitleSelection.UiLanguage)
        {
            if (itemId == null)
            {
                throw new ArgumentNullException(nameof(itemId));
            }

            if (string.IsNullOrWhiteSpace(itemId))
            {
                throw new ArgumentException("Playback requires an item id.", nameof(itemId));
            }

            if (sources == null)
            {
                throw new ArgumentNullException(nameof(sources));
            }

            if (sources.Count == 0)
            {
                throw new InvalidOperationException("Playback requires at least one media source.");
            }

            var language = string.IsNullOrWhiteSpace(subtitleLanguage) ? SubtitleSelection.UiLanguage : subtitleLanguage;
            var selection = ResolveSelection(itemId, sources, resumeTicks, preferredMediaSourceId,
                audioStreamIndex, subtitleStreamIndex, language);
            await StartBackendAsync(selection.MediaSource, resumeTicks, itemId, sources,
                selection.AudioStreamIndex, selection.SubtitleStreamIndex, restoreOnFailure: false,
                subtitlesDisabled: subtitleStreamIndex == -1, language: language).ConfigureAwait(false);
        }

        // The selection is revalidated against fresh PlaybackInfo. A blank
        // or ambiguous ID cannot identify the cut the user actually chose.
        public static IReadOnlyList<EmbyMediaSource> SelectableSources(IReadOnlyList<EmbyMediaSource> sources) =>
            sources.Where(source => !string.IsNullOrWhiteSpace(source.Id))
                .GroupBy(source => source.Id, StringComparer.Ordinal)
                .Where(group => group.Count() == 1).Select(group => group.Single()).ToList();

        internal static PlaybackDescriptor ResolveSelection(string itemId, IReadOnlyList<EmbyMediaSource> sources,
            long resumeTicks, string preferredMediaSourceId, int? audioStreamIndex, int? subtitleStreamIndex, string language)
        {
            var selected = SelectInitialMediaSource(sources, preferredMediaSourceId);
            // Stream indices are local to a version. PlaybackInfo may return a different version.
            var sameVersion = !string.IsNullOrWhiteSpace(preferredMediaSourceId) &&
                string.Equals(selected.Id, preferredMediaSourceId, StringComparison.Ordinal);
            int? Available(int? index, EmbyStreamKind kind) =>
                sameVersion && index >= 0 && selected.Streams.Any(s => s.Kind == kind && s.Index == index &&
                    (kind != EmbyStreamKind.Subtitle || SubtitleSelection.IsSupported(s)))
                    ? index : null;

            // null means automatic. Only an explicit -1 should suppress subtitles across versions.
            var subtitle = subtitleStreamIndex == -1 ? null :
                Available(subtitleStreamIndex, EmbyStreamKind.Subtitle) ?? SubtitleSelection.Choose(selected, language);
            return new PlaybackDescriptor(itemId, selected, sources, resumeTicks,
                Available(audioStreamIndex, EmbyStreamKind.Audio), subtitle);
        }

        private static EmbyMediaSource SelectInitialMediaSource(
            IReadOnlyList<EmbyMediaSource> sources,
            string preferredMediaSourceId)
        {
            if (!string.IsNullOrWhiteSpace(preferredMediaSourceId))
            {
                var preferredSource = sources.FirstOrDefault(candidate =>
                    string.Equals(candidate.Id, preferredMediaSourceId, StringComparison.Ordinal));
                if (preferredSource != null)
                {
                    return preferredSource;
                }
            }

            return sources[0];
        }

        public async Task ReopenRouteAsync(PlaybackDescriptor previous, IReadOnlyList<EmbyMediaSource> sources,
            long position, bool paused, System.Threading.CancellationToken cancellation = default)
        {
            cancellation.ThrowIfCancellationRequested();
            // A different cut may have different time codes and track indices.
            if (!sources.Any(source => source.Id == previous.MediaSource.Id))
                throw new InvalidOperationException("The current version is unavailable on this route.");
            await StartAsync(previous.ItemId, sources, position, previous.MediaSource.Id,
                previous.AudioStreamIndex, previous.SubtitleStreamIndex ?? -1, _subtitleLanguage).ConfigureAwait(false);
            cancellation.ThrowIfCancellationRequested();
            if (CurrentDescriptor?.MediaSource.Id != previous.MediaSource.Id || State != PlaybackState.Playing)
                throw new InvalidOperationException("The route could not be opened.");
            if (paused)
            {
                await PauseAsync().ConfigureAwait(false);
                cancellation.ThrowIfCancellationRequested();
                if (CurrentDescriptor?.MediaSource.Id != previous.MediaSource.Id || State != PlaybackState.Paused)
                    throw new InvalidOperationException("The reopened route stopped before it could be paused.");
            }
        }

        public async Task SwitchMediaSourceAsync(string mediaSourceId)
        {
            if (mediaSourceId == null)
            {
                throw new ArgumentNullException(nameof(mediaSourceId));
            }

            var current = EnsureStarted();
            var source = SelectableSources(current.AvailableSources).FirstOrDefault(candidate =>
                string.Equals(candidate.Id, mediaSourceId, StringComparison.Ordinal));

            if (source == null)
            {
                throw new InvalidOperationException("The requested media source is not available.");
            }

            await StartBackendAsync(
                source,
                _backend.CurrentPositionTicks,
                current.ItemId,
                current.AvailableSources,
                null,
                _subtitlesDisabled ? null : SubtitleSelection.Choose(source, _subtitleLanguage),
                restoreOnFailure: true).ConfigureAwait(false);
        }

        public async Task SwitchAudioStreamAsync(int? audioStreamIndex)
        {
            var current = EnsureStarted();
            ValidateStreamIndex(current.MediaSource, audioStreamIndex, EmbyStreamKind.Audio, nameof(audioStreamIndex));
            if (audioStreamIndex.HasValue && _backend is IPlaybackStreamSwitchingBackend streamSwitchingBackend)
            {
                await SwitchAudioStreamInPlaceAsync(current, streamSwitchingBackend, audioStreamIndex.Value).ConfigureAwait(false);
                return;
            }

            await StartBackendAsync(
                current.MediaSource,
                _backend.CurrentPositionTicks,
                current.ItemId,
                current.AvailableSources,
                audioStreamIndex,
                current.SubtitleStreamIndex,
                restoreOnFailure: true).ConfigureAwait(false);
        }

        public async Task<bool> ReloadSubtitleEncodingAsync(int codePage)
        {
            var current = EnsureStarted();
            if (_backend is not IPlaybackStreamSwitchingBackend backend ||
                current.SubtitleStreamIndex is not int index ||
                !current.MediaSource.SubtitleStreams.Any(t => t.Index == index && t.IsExternal))
                throw new InvalidOperationException("No external subtitle is selected.");
            return await SwitchSubtitleStreamInPlaceAsync(current, backend, index, codePage).ConfigureAwait(false);
        }

        public async Task SwitchSubtitleStreamAsync(int? subtitleStreamIndex)
        {
            var current = EnsureStarted();
            ValidateStreamIndex(current.MediaSource, subtitleStreamIndex, EmbyStreamKind.Subtitle, nameof(subtitleStreamIndex));
            if (_backend is IPlaybackStreamSwitchingBackend streamSwitchingBackend)
            {
                await SwitchSubtitleStreamInPlaceAsync(current, streamSwitchingBackend, subtitleStreamIndex).ConfigureAwait(false);
                return;
            }

            await StartBackendAsync(
                current.MediaSource,
                _backend.CurrentPositionTicks,
                current.ItemId,
                current.AvailableSources,
                current.AudioStreamIndex,
                subtitleStreamIndex,
                restoreOnFailure: true, subtitlesDisabled: !subtitleStreamIndex.HasValue).ConfigureAwait(false);
        }

        public async Task PauseAsync()
        {
            var descriptor = EnsureStarted();
            await _backend.PauseAsync().ConfigureAwait(false);
            // A decoder can fail while the pause request is in flight.
            SetState(PlaybackState.Paused, expected: descriptor);
        }

        public async Task ResumeAsync()
        {
            var descriptor = EnsureStarted();
            await _backend.ResumeAsync().ConfigureAwait(false);
            SetState(PlaybackState.Playing, expected: descriptor);
        }

        public Task SeekAsync(long positionTicks)
        {
            EnsureStarted();
            return _backend.SeekAsync(positionTicks);
        }

        public PlaybackProgressRequest CreateProgressRequest(PlaybackProgressEvent eventName)
        {
            var session = CreateSessionRequest();

            return new PlaybackProgressRequest
            {
                ItemId = session.ItemId,
                MediaSourceId = session.MediaSourceId,
                PlaySessionId = session.PlaySessionId,
                PositionTicks = session.PositionTicks,
                IsPaused = session.IsPaused,
                PlayMethod = session.PlayMethod,
                AudioStreamIndex = session.AudioStreamIndex,
                SubtitleStreamIndex = session.SubtitleStreamIndex,
                EventName = eventName,
            };
        }

        public PlaybackSessionRequest CreateSessionRequest()
        {
            var descriptor = EnsureStarted();
            var source = descriptor.MediaSource;

            return new PlaybackSessionRequest
            {
                ItemId = descriptor.ItemId,
                MediaSourceId = source.Id,
                PlaySessionId = string.IsNullOrWhiteSpace(source.PlaySessionId) ? null : source.PlaySessionId,
                PositionTicks = Math.Max(0, _backend.CurrentPositionTicks),
                IsPaused = State == PlaybackState.Paused,
                PlayMethod = PlaybackPlayMethod.DirectPlay,
                AudioStreamIndex = descriptor.AudioStreamIndex,
                SubtitleStreamIndex = descriptor.SubtitleStreamIndex
            };
        }

        public async Task StopAsync()
        {
            var generation = BeginOperation();
            await _backend.StopAsync().ConfigureAwait(false);
            SetState(PlaybackState.Stopped, generation: generation);
        }

        private async Task SwitchAudioStreamInPlaceAsync(
            PlaybackDescriptor current,
            IPlaybackStreamSwitchingBackend streamSwitchingBackend,
            int audioStreamIndex)
        {
            await streamSwitchingBackend.SwitchAudioStreamAsync(audioStreamIndex).ConfigureAwait(false);
            lock (_stateGate)
            {
                if (ReferenceEquals(current, CurrentDescriptor))
                    UpdateCurrentDescriptor(current, audioStreamIndex, current.SubtitleStreamIndex, current.ExternalSubtitleText);
            }
        }

        private async Task<bool> SwitchSubtitleStreamInPlaceAsync(
            PlaybackDescriptor current,
            IPlaybackStreamSwitchingBackend streamSwitchingBackend,
            int? subtitleStreamIndex, int? codePage = null)
        {
            var generation = BeginOperation();
            var text = await LoadExternalAsync(current.ItemId, current.MediaSource, subtitleStreamIndex, codePage).ConfigureAwait(false);
            if (!IsCurrent(generation) || !ReferenceEquals(current, CurrentDescriptor)) return false;
            if (text != null)
                await ((IExternalSubtitlePlayback)_backend).SwitchExternalSubtitleAsync(subtitleStreamIndex!.Value, text).ConfigureAwait(false);
            else
                await streamSwitchingBackend.SwitchSubtitleStreamAsync(subtitleStreamIndex).ConfigureAwait(false);

            if (!IsCurrent(generation)) return false;
            var actual = ResolveSubtitle(subtitleStreamIndex);
            lock (_stateGate)
            {
                if (generation != _generation || !ReferenceEquals(current, CurrentDescriptor)) return false;
                UpdateCurrentDescriptor(current, current.AudioStreamIndex, actual,
                    actual == subtitleStreamIndex ? text : null);
                if (!codePage.HasValue) _subtitlesDisabled = !subtitleStreamIndex.HasValue;
                return true;
            }
        }

        private async Task<string?> LoadExternalAsync(string item, EmbyMediaSource source, int? index, int? codePage = null)
        {
            if (index == null) return null;
            var track = source.SubtitleStreams.First(s => s.Index == index);
            if (!track.IsExternal) return null;
            if (_loadSubtitle == null || _backend is not IExternalSubtitlePlayback || !SubtitleSelection.IsSupported(track))
                throw new NotSupportedException("不支持此外挂字幕格式。");
            return await _loadSubtitle(item, source.Id, track, codePage).ConfigureAwait(false);
        }

        private async Task StartBackendAsync(
            EmbyMediaSource source,
            long startPositionTicks,
            string itemId,
            IReadOnlyList<EmbyMediaSource> availableSources,
            int? audioStreamIndex,
            int? subtitleStreamIndex,
            bool restoreOnFailure,
            bool? subtitlesDisabled = null,
            string? language = null)
        {
            var generation = BeginOperation();
            string? externalText = null;
            try
            {
                // StartAsync probes the display for the calling view before
                // native playback moves to a worker. A delayed sidecar (even
                // on fallback) must not move that probe off the view thread.
                externalText = await LoadExternalAsync(itemId, source, subtitleStreamIndex);
            }
            catch (Exception ex) when (ex is System.Net.Http.HttpRequestException or OperationCanceledException
                or System.IO.IOException or System.IO.InvalidDataException or NotSupportedException or InvalidOperationException)
            {
                // A sidecar download must never prevent video startup.
                subtitleStreamIndex = SubtitleSelection.Choose(source, language ?? _subtitleLanguage, embeddedOnly: true);
            }
            // The user may have backed out or launched another item during the download.
            if (!IsCurrent(generation)) return;
            // PlaybackInfo can select a shorter cut than the one advertised to the UI.
            // Limit the open request only, without rewriting the item's resume position.
            if (source.RunTimeTicks > 0 && startPositionTicks >= source.RunTimeTicks)
                startPositionTicks = Math.Max(source.RunTimeTicks / 2, source.RunTimeTicks - TimeSpan.TicksPerSecond);

            var descriptor = new PlaybackDescriptor(
                itemId,
                source,
                availableSources,
                startPositionTicks,
                audioStreamIndex,
                subtitleStreamIndex) { ExternalSubtitleText = externalText };
            var previousState = State;

            SetState(PlaybackState.Opening, generation: generation);
            lock (_stateGate)
            {
                if (generation != _generation) return;
                _backendOpening = true;
            }
            try
            {
                await _backend.StartAsync(descriptor).ConfigureAwait(false);
                if (!IsCurrent(generation)) return;

                var actual = ResolveSubtitle(subtitleStreamIndex);
                if (actual != subtitleStreamIndex)
                    descriptor = new PlaybackDescriptor(itemId, source, availableSources,
                        startPositionTicks, audioStreamIndex, actual);
            }
            catch
            {
                SetState(restoreOnFailure ? previousState : PlaybackState.Failed, generation: generation);
                throw;
            }

            SetState(PlaybackState.Playing, generation: generation, commit: () =>
            {
                CurrentDescriptor = descriptor;
                if (subtitlesDisabled.HasValue) _subtitlesDisabled = subtitlesDisabled.Value;
                if (language != null) _subtitleLanguage = language;
            });
        }

        // Read outside the state lock. A terminal notification during the read
        // invalidates the generation before either caller commits its descriptor.
        private int? ResolveSubtitle(int? requested) =>
            _backend is ISubtitleSelectionProvider selection &&
            selection.TryGetSelectedSubtitle(out var selected) ? selected : requested;

        private void UpdateCurrentDescriptor(PlaybackDescriptor current, int? audioStreamIndex, int? subtitleStreamIndex, string? text)
        {
            CurrentDescriptor = new PlaybackDescriptor(
                current.ItemId, current.MediaSource, current.AvailableSources, current.StartPositionTicks,
                audioStreamIndex, subtitleStreamIndex) { ExternalSubtitleText = text };
        }

        private PlaybackDescriptor EnsureStarted() =>
            CurrentDescriptor ?? throw new InvalidOperationException("Playback has not been started.");

        private static void ValidateStreamIndex(EmbyMediaSource source, int? streamIndex, EmbyStreamKind expectedKind, string parameterName)
        {
            if (!streamIndex.HasValue)
            {
                return;
            }

            if (streamIndex.Value < 0)
            {
                throw new ArgumentOutOfRangeException(parameterName, "Stream index cannot be negative.");
            }

            var found = source.Streams.Any(stream =>
                stream.Index == streamIndex.Value && stream.Kind == expectedKind);
            if (!found)
            {
                throw new ArgumentOutOfRangeException(parameterName, "Stream index is not available on the current media source.");
            }
        }

        private int BeginOperation()
        {
            lock (_stateGate)
            {
                _backendOpening = false;
                return ++_generation;
            }
        }

        private bool IsCurrent(int generation)
        {
            lock (_stateGate) return generation == _generation;
        }

        private void Backend_OnStateChanged(object? sender, PlaybackStateChangedEventArgs args) =>
            SetState(args.State, args.Message, args.PositionTicks);

        private void SetState(PlaybackState state, string message = "", long? positionTicks = null,
            int? generation = null, Action? commit = null, PlaybackDescriptor? expected = null)
        {
            lock (_stateGate)
            {
                if (generation.HasValue && generation != _generation) return;
                if (expected != null && !ReferenceEquals(expected, CurrentDescriptor)) return;
                if (state == PlaybackState.Failed || state == PlaybackState.Stopped)
                {
                    // The old item can end while the next item's sidecar is
                    // loading. Only cancel an open already owned by the backend.
                    if (_backendOpening) ++_generation;
                    _backendOpening = false;
                    CurrentDescriptor = null;
                }
                else
                {
                    if (generation.HasValue) _backendOpening = false;
                    else if (!_backendOpening && CurrentDescriptor == null) return;
                    commit?.Invoke();
                }

                State = state;
                _notifications.Enqueue(new PlaybackStateChangedEventArgs(state, message, positionTicks));
                if (_notifying) return;
                _notifying = true;
            }

            DrainNotifications();
        }

        // Drain reentrant events in order. A subscriber exception must not
        // leave a queued terminal event behind for the next open.
        private void DrainNotifications()
        {
            System.Runtime.ExceptionServices.ExceptionDispatchInfo? failure = null;
            while (true)
            {
                PlaybackStateChangedEventArgs next;
                lock (_stateGate)
                {
                    if (_notifications.Count == 0)
                    {
                        _notifying = false;
                        break;
                    }
                    next = _notifications.Dequeue();
                }
                try { StateChanged?.Invoke(this, next); }
                catch (Exception error)
                {
                    failure ??= System.Runtime.ExceptionServices.ExceptionDispatchInfo.Capture(error);
                }
            }
            failure?.Throw();
        }
    }
}
