using System.Linq;
using NoiraPlayer.Core.Emby;
using NoiraPlayer.Core.Playback;
using Windows.Storage;

namespace NoiraPlayer.App.Storage
{
    public sealed class PlaybackPreferenceStore
    {
        public const string ThumbstickSeekPreviewEnabledKey = "Playback.ThumbstickSeekPreviewEnabled";
        private const string AudioDefaultsKey = "Playback.AudioDelay.Defaults";

        private readonly ApplicationDataContainer _settings;

        public PlaybackPreferenceStore()
            : this(ApplicationData.Current.LocalSettings)
        {
        }

        public PlaybackPreferenceStore(ApplicationDataContainer settings)
        {
            _settings = settings;
        }

        public AudioDelay ReadAudioDefaults()
        {
            if (!_settings.Values.TryGetValue(AudioDefaultsKey, out var raw) ||
                raw is not ApplicationDataCompositeValue pair) return default;
            int Read(string mode) => pair.TryGetValue(mode, out var value) &&
                value is int ms && AudioDelay.Valid(ms) ? ms : 0;
            return new(Read("SDR"), Read("HDR"));
        }

        public void SaveAudioDefaults(AudioDelay value)
        {
            if (!AudioDelay.Valid(value.SdrMs) || !AudioDelay.Valid(value.HdrMs))
                throw new System.ArgumentOutOfRangeException(nameof(value));
            _settings.Values[AudioDefaultsKey] = new ApplicationDataCompositeValue
            {
                ["SDR"] = value.SdrMs, ["HDR"] = value.HdrMs
            };
        }

        public AudioDelaySelection ReadAudioDelay(string key) => new(ReadAudioDefaults(),
            _settings.Values.TryGetValue(key, out var raw) && raw is int ms && AudioDelay.Valid(ms) ? ms : null);

        public AudioDelaySelection SaveSourceDelay(string key, int? value)
        {
            var defaults = ReadAudioDefaults();
            if (value is int ms)
            {
                if (!AudioDelay.Valid(ms)) throw new System.ArgumentOutOfRangeException(nameof(value));
                _settings.Values[key] = ms;
            }
            else _settings.Values.Remove(key);
            return new(defaults, value);
        }

        public AudioDelaySelection PromoteSourceDelay(string key, int ms, bool hdr, bool both)
        {
            // Promote a preview directly, without writing an intermediate override.
            // Read the latest default for the output outside the chosen scope.
            var previous = ReadAudioDelay(key);
            var next = both ? new AudioDelay(ms, ms) : previous.Defaults.Set(hdr, ms);
            if (previous.Defaults != next) SaveAudioDefaults(next);
            if (!previous.SourceMs.HasValue) return new(next, null);
            try { _settings.Values.Remove(key); }
            catch
            {
                if (previous.Defaults != next) SaveAudioDefaults(previous.Defaults);
                throw;
            }
            return new(next, null);
        }

        public int ReadSubtitleEncoding(string key)
        {
            return _settings.Values.TryGetValue(key, out var value) &&
                value is int page && SubtitleEncoding.Choices.Contains(page) ? page : SubtitleEncoding.Auto;
        }

        public void SaveSubtitleEncoding(string key, int page)
        {
            if (page == SubtitleEncoding.Auto) _settings.Values.Remove(key);
            else if (SubtitleEncoding.Choices.Contains(page)) _settings.Values[key] = page;
            else throw new System.ArgumentOutOfRangeException(nameof(page));
        }

        public bool IsThumbstickSeekPreviewEnabled()
        {
            object? value;
            if (!_settings.Values.TryGetValue(ThumbstickSeekPreviewEnabledKey, out value) || value == null)
            {
                return true;
            }

            return value is bool enabled ? enabled : true;
        }

        public void SetThumbstickSeekPreviewEnabled(bool isEnabled)
        {
            _settings.Values[ThumbstickSeekPreviewEnabledKey] = isEnabled;
        }
    }
}
