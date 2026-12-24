using System.Linq;
using NoiraPlayer.Core.Emby;
using Windows.Storage;

namespace NoiraPlayer.App.Storage
{
    public sealed class PlaybackPreferenceStore
    {
        public const string ThumbstickSeekPreviewEnabledKey = "Playback.ThumbstickSeekPreviewEnabled";

        private readonly ApplicationDataContainer _settings;

        public PlaybackPreferenceStore()
            : this(ApplicationData.Current.LocalSettings)
        {
        }

        public PlaybackPreferenceStore(ApplicationDataContainer settings)
        {
            _settings = settings;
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
