using System;
using System.Threading.Tasks;
using NoiraPlayer.Core.PlaybackQuality;

namespace NoiraPlayer.Core.Playback
{
    public sealed class NativeDirectXPlaybackBackend :
        IPlaybackBackend,
        IPlaybackBackendDiagnostics,
        ISubtitleSelectionProvider,
        IPlaybackQualityMetricsProvider,
        IPlaybackQualityMetricsProviderIdentity,
        IExternalSubtitlePlayback,
        IPlaybackStreamSwitchingBackend
    {
        private readonly INativePlaybackEngine _engine;

        public NativeDirectXPlaybackBackend(INativePlaybackEngine engine)
        {
            _engine = engine ?? throw new ArgumentNullException(nameof(engine));
            _engine.StateChanged += Engine_OnStateChanged;
        }

        public event EventHandler<PlaybackStateChangedEventArgs>? StateChanged;

        public long CurrentPositionTicks => _engine.CurrentPositionTicks;

        public long DurationTicks => _engine.DurationTicks;

        public PlaybackBackendCapabilities Capabilities => _engine.Capabilities;

        public PlaybackDisplayStatus DisplayStatus => _engine.DisplayStatus;

        public string PlaybackQualityMetricsProviderId
        {
            get
            {
                if (_engine is IPlaybackQualityMetricsProviderIdentity identity &&
                    !string.IsNullOrWhiteSpace(identity.PlaybackQualityMetricsProviderId))
                {
                    return identity.PlaybackQualityMetricsProviderId;
                }

                return "native-directx";
            }
        }

        public bool TryGetSelectedSubtitle(out int? streamIndex)
        {
            streamIndex = null;
            return _engine is ISubtitleSelectionProvider selection &&
                selection.TryGetSelectedSubtitle(out streamIndex);
        }

        public bool TryGetQualityMetrics(out PlaybackQualityMetricsSnapshot metrics)
        {
            if (_engine is IPlaybackQualityMetricsProvider provider)
            {
                return provider.TryGetQualityMetrics(out metrics);
            }

            metrics = new PlaybackQualityMetricsSnapshot();
            return false;
        }

        public Task StartAsync(PlaybackDescriptor descriptor)
        {
            if (descriptor == null)
            {
                throw new ArgumentNullException(nameof(descriptor));
            }

            var source = descriptor.MediaSource;
            var request = new NativePlaybackOpenRequest(
                descriptor.ItemId,
                source.Id,
                source.DirectStreamUrl,
                descriptor.StartPositionTicks,
                descriptor.AudioStreamIndex,
                descriptor.SubtitleStreamIndex,
                source.VideoFrameRate) { ExternalSubtitleText = descriptor.ExternalSubtitleText };

            return _engine.OpenAsync(request);
        }

        public Task PauseAsync()
        {
            return _engine.PauseAsync();
        }

        public Task ResumeAsync()
        {
            return _engine.ResumeAsync();
        }

        public Task SeekAsync(long positionTicks)
        {
            return _engine.SeekAsync(positionTicks);
        }

        public Task StopAsync()
        {
            return _engine.StopAsync();
        }

        public Task SwitchAudioStreamAsync(int audioStreamIndex)
        {
            return _engine.SwitchAudioStreamAsync(audioStreamIndex);
        }

        public Task SwitchExternalSubtitleAsync(int index, string text) =>
            _engine is IExternalSubtitlePlayback external
                ? external.SwitchExternalSubtitleAsync(index, text)
                : throw new NotSupportedException("External subtitles are unavailable.");

        public Task SwitchSubtitleStreamAsync(int? subtitleStreamIndex)
        {
            return _engine.SwitchSubtitleStreamAsync(subtitleStreamIndex);
        }

        private void Engine_OnStateChanged(object? sender, PlaybackStateChangedEventArgs args)
        {
            StateChanged?.Invoke(this, args);
        }
    }
}
