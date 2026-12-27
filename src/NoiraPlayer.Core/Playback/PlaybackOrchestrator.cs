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
        private IReadOnlyList<EmbyMediaSource> _availableSources = Array.Empty<EmbyMediaSource>();
        private string _currentItemId = "";
        private int? _audioStreamIndex;
        private int? _subtitleStreamIndex;
        private int _subtitleLoadGeneration;
        private bool _subtitlesDisabled;
        private string _subtitleLanguage = SubtitleSelection.UiLanguage;
        private readonly Func<string, string, EmbyMediaStream, int?, Task<string>>? _loadSubtitle;
        private bool _backendStartInProgress;
        private bool _terminalStateDuringBackendStart;
        private bool _backendCommandInProgress;
        private bool _terminalStateDuringBackendCommand;

        public PlaybackOrchestrator(IPlaybackBackend backend,
            Func<string, string, EmbyMediaStream, int?, Task<string>>? loadSubtitle = null)
        {
            _loadSubtitle = loadSubtitle;
            _backend = backend ?? throw new ArgumentNullException(nameof(backend));
            _backend.StateChanged += Backend_OnStateChanged;
        }

        public PlaybackState State { get; private set; } = PlaybackState.Stopped;

        public EmbyMediaSource? CurrentMediaSource { get; private set; }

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

            _subtitleLanguage = string.IsNullOrWhiteSpace(subtitleLanguage) ? SubtitleSelection.UiLanguage : subtitleLanguage;
            var selection = ResolveSelection(itemId, sources, resumeTicks, preferredMediaSourceId,
                audioStreamIndex, subtitleStreamIndex, _subtitleLanguage);
            await StartBackendAsync(selection.MediaSource, resumeTicks, itemId, sources,
                selection.AudioStreamIndex, selection.SubtitleStreamIndex, restoreOnFailure: false).ConfigureAwait(false);
            _subtitlesDisabled = subtitleStreamIndex == -1;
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

            EnsureStarted();

            var source = SelectableSources(_availableSources).FirstOrDefault(candidate =>
                string.Equals(candidate.Id, mediaSourceId, StringComparison.Ordinal));

            if (source == null)
            {
                throw new InvalidOperationException("The requested media source is not available.");
            }

            await StartBackendAsync(
                source,
                _backend.CurrentPositionTicks,
                _currentItemId,
                _availableSources,
                null,
                _subtitlesDisabled ? null : SubtitleSelection.Choose(source, _subtitleLanguage),
                restoreOnFailure: true).ConfigureAwait(false);
        }

        public async Task SwitchAudioStreamAsync(int? audioStreamIndex)
        {
            EnsureStarted();
            ValidateStreamIndex(audioStreamIndex, EmbyStreamKind.Audio, nameof(audioStreamIndex));
            if (audioStreamIndex.HasValue && _backend is IPlaybackStreamSwitchingBackend streamSwitchingBackend)
            {
                await SwitchAudioStreamInPlaceAsync(streamSwitchingBackend, audioStreamIndex.Value).ConfigureAwait(false);
                return;
            }

            await StartBackendAsync(
                CurrentMediaSource!,
                _backend.CurrentPositionTicks,
                _currentItemId,
                _availableSources,
                audioStreamIndex,
                _subtitleStreamIndex,
                restoreOnFailure: true).ConfigureAwait(false);
        }

        public async Task<bool> ReloadSubtitleEncodingAsync(int codePage)
        {
            EnsureStarted();
            if (_backend is not IPlaybackStreamSwitchingBackend backend ||
                _subtitleStreamIndex is not int index ||
                !CurrentMediaSource!.SubtitleStreams.Any(t => t.Index == index && t.IsExternal))
                throw new InvalidOperationException("No external subtitle is selected.");
            return await SwitchSubtitleStreamInPlaceAsync(backend, index, codePage).ConfigureAwait(false);
        }

        public async Task SwitchSubtitleStreamAsync(int? subtitleStreamIndex)
        {
            EnsureStarted();
            ValidateStreamIndex(subtitleStreamIndex, EmbyStreamKind.Subtitle, nameof(subtitleStreamIndex));
            if (_backend is IPlaybackStreamSwitchingBackend streamSwitchingBackend)
            {
                await SwitchSubtitleStreamInPlaceAsync(streamSwitchingBackend, subtitleStreamIndex).ConfigureAwait(false);
                _subtitlesDisabled = !subtitleStreamIndex.HasValue;
                return;
            }

            await StartBackendAsync(
                CurrentMediaSource!,
                _backend.CurrentPositionTicks,
                _currentItemId,
                _availableSources,
                _audioStreamIndex,
                subtitleStreamIndex,
                restoreOnFailure: true).ConfigureAwait(false);
            _subtitlesDisabled = !subtitleStreamIndex.HasValue;
        }

        public async Task PauseAsync()
        {
            EnsureStarted();
            var descriptor = CurrentDescriptor;
            await _backend.PauseAsync().ConfigureAwait(false);
            // A decoder can fail while the pause request is in flight.
            if (descriptor != null && ReferenceEquals(descriptor, CurrentDescriptor)) SetState(PlaybackState.Paused);
        }

        public async Task ResumeAsync()
        {
            EnsureStarted();
            var descriptor = CurrentDescriptor;
            await _backend.ResumeAsync().ConfigureAwait(false);
            if (descriptor != null && ReferenceEquals(descriptor, CurrentDescriptor)) SetState(PlaybackState.Playing);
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
            EnsureStarted();
            var descriptor = CurrentDescriptor!;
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
            System.Threading.Interlocked.Increment(ref _subtitleLoadGeneration);
            await _backend.StopAsync().ConfigureAwait(false);
            SetState(PlaybackState.Stopped);
            ClearPlaybackContext();
        }

        private async Task SwitchAudioStreamInPlaceAsync(
            IPlaybackStreamSwitchingBackend streamSwitchingBackend,
            int audioStreamIndex)
        {
            _backendCommandInProgress = true;
            _terminalStateDuringBackendCommand = false;
            try
            {
                await streamSwitchingBackend.SwitchAudioStreamAsync(audioStreamIndex).ConfigureAwait(false);
            }
            finally
            {
                _backendCommandInProgress = false;
            }

            if (_terminalStateDuringBackendCommand)
            {
                _terminalStateDuringBackendCommand = false;
                return;
            }

            UpdateCurrentDescriptor(audioStreamIndex, _subtitleStreamIndex, CurrentDescriptor?.ExternalSubtitleText);
        }

        private async Task<bool> SwitchSubtitleStreamInPlaceAsync(
            IPlaybackStreamSwitchingBackend streamSwitchingBackend,
            int? subtitleStreamIndex, int? codePage = null)
        {
            string? text;
            var generation = System.Threading.Interlocked.Increment(ref _subtitleLoadGeneration);
            _backendCommandInProgress = true;
            _terminalStateDuringBackendCommand = false;
            try
            {
                text = await LoadExternalAsync(_currentItemId, CurrentMediaSource!, subtitleStreamIndex, codePage).ConfigureAwait(false);
                if (generation != System.Threading.Volatile.Read(ref _subtitleLoadGeneration) || _terminalStateDuringBackendCommand)
                    return false;
                if (text != null)
                    await ((IExternalSubtitlePlayback)_backend).SwitchExternalSubtitleAsync(subtitleStreamIndex!.Value, text).ConfigureAwait(false);
                else
                    await streamSwitchingBackend.SwitchSubtitleStreamAsync(subtitleStreamIndex).ConfigureAwait(false);
            }
            finally
            {
                _backendCommandInProgress = false;
            }

            if (_terminalStateDuringBackendCommand)
            {
                _terminalStateDuringBackendCommand = false;
                return false;
            }

            if (generation != System.Threading.Volatile.Read(ref _subtitleLoadGeneration)) return false;
            UpdateCurrentDescriptor(_audioStreamIndex, subtitleStreamIndex, text);
            return true;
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
            bool restoreOnFailure)
        {
            var generation = System.Threading.Interlocked.Increment(ref _subtitleLoadGeneration);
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
                subtitleStreamIndex = SubtitleSelection.Choose(source, _subtitleLanguage, embeddedOnly: true);
            }
            // The user may have backed out or launched another item during the download.
            if (generation != System.Threading.Volatile.Read(ref _subtitleLoadGeneration)) return;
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

            SetState(PlaybackState.Opening);

            try
            {
                _backendStartInProgress = true;
                _terminalStateDuringBackendStart = false;
                await _backend.StartAsync(descriptor).ConfigureAwait(false);
            }
            catch
            {
                if (_terminalStateDuringBackendStart)
                {
                    _terminalStateDuringBackendStart = false;
                    throw;
                }

                if (!restoreOnFailure)
                {
                    ClearPlaybackContext();
                }

                SetState(restoreOnFailure ? previousState : PlaybackState.Failed);
                throw;
            }
            finally
            {
                _backendStartInProgress = false;
            }

            if (_terminalStateDuringBackendStart)
            {
                _terminalStateDuringBackendStart = false;
                return;
            }

            // A stale Emby index or an unsupported decoder can leave video playing without captions.
            if (subtitleStreamIndex.HasValue && _backend is PlaybackQuality.IPlaybackQualityMetricsProvider provider &&
                provider.TryGetQualityMetrics(out var metrics) && metrics.SelectedSubtitleStreamIndex < 0)
            {
                subtitleStreamIndex = null;
                descriptor = new PlaybackDescriptor(itemId, source, availableSources, startPositionTicks, audioStreamIndex);
            }
            _currentItemId = itemId;
            _availableSources = availableSources;
            _audioStreamIndex = audioStreamIndex;
            _subtitleStreamIndex = subtitleStreamIndex;
            CurrentMediaSource = source;
            CurrentDescriptor = descriptor;
            SetState(PlaybackState.Playing);
        }

        private void UpdateCurrentDescriptor(int? audioStreamIndex, int? subtitleStreamIndex, string? text)
        {
            _audioStreamIndex = audioStreamIndex;
            _subtitleStreamIndex = subtitleStreamIndex;
            CurrentDescriptor = new PlaybackDescriptor(
                _currentItemId,
                CurrentMediaSource!,
                _availableSources,
                CurrentDescriptor?.StartPositionTicks ?? 0,
                audioStreamIndex,
                subtitleStreamIndex) { ExternalSubtitleText = text };
        }

        private void EnsureStarted()
        {
            if (_availableSources.Count == 0 || string.IsNullOrEmpty(_currentItemId) || CurrentMediaSource == null)
            {
                throw new InvalidOperationException("Playback has not been started.");
            }
        }

        private void ValidateStreamIndex(int? streamIndex, EmbyStreamKind expectedKind, string parameterName)
        {
            if (!streamIndex.HasValue)
            {
                return;
            }

            if (streamIndex.Value < 0)
            {
                throw new ArgumentOutOfRangeException(parameterName, "Stream index cannot be negative.");
            }

            var found = CurrentMediaSource!.Streams.Any(stream =>
                stream.Index == streamIndex.Value && stream.Kind == expectedKind);
            if (!found)
            {
                throw new ArgumentOutOfRangeException(parameterName, "Stream index is not available on the current media source.");
            }
        }

        private void Backend_OnStateChanged(object? sender, PlaybackStateChangedEventArgs args)
        {
            if (args.State == PlaybackState.Failed || args.State == PlaybackState.Stopped)
            {
                if (_backendStartInProgress)
                {
                    _terminalStateDuringBackendStart = true;
                }

                if (_backendCommandInProgress)
                {
                    _terminalStateDuringBackendCommand = true;
                }

                ClearPlaybackContext();
            }

            SetState(args.State, args.Message, args.PositionTicks);
        }

        private void SetState(PlaybackState state, string message = "", long? positionTicks = null)
        {
            State = state;
            StateChanged?.Invoke(this, new PlaybackStateChangedEventArgs(state, message, positionTicks));
        }

        private void ClearPlaybackContext()
        {
            CurrentMediaSource = null;
            CurrentDescriptor = null;
            _currentItemId = "";
            _availableSources = Array.Empty<EmbyMediaSource>();
            _audioStreamIndex = null;
            _subtitleStreamIndex = null;
        }
    }
}
