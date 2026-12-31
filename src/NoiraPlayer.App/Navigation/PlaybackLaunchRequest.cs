using System;
using System.Collections.Generic;
using NoiraPlayer.Core.Emby;
using NoiraPlayer.Core.Playback;

namespace NoiraPlayer.App.Navigation
{
    internal class PlaybackLaunchRequest
    {
        public PlaybackLaunchRequest(
            string itemId,
            string itemName = "",
            long startPositionTicks = 0,
            string mediaSourceId = "",
            long runtimeTicks = 0,
            int? audioStreamIndex = null,
            int? subtitleStreamIndex = null,
            string subtitleLanguage = "",
            string? playbackId = null,
            IReadOnlyList<EmbyMediaSource>? preview = null,
            PlaybackInfoHandoff? playbackInfo = null,
            bool requireMediaSource = false)
        {
            Preview = preview ?? Array.Empty<EmbyMediaSource>();
            PlaybackInfo = playbackInfo;
            PlaybackId = playbackId;
            ItemId = itemId ?? "";
            ItemName = itemName ?? "";
            StartPositionTicks = startPositionTicks < 0 ? 0 : startPositionTicks;
            MediaSourceId = mediaSourceId ?? "";
            RequireMediaSource = requireMediaSource;
            AudioStreamIndex = audioStreamIndex;
            SubtitleStreamIndex = subtitleStreamIndex;
            SubtitleLanguage = subtitleLanguage;
            RuntimeTicks = runtimeTicks < 0 ? 0 : runtimeTicks;
        }

        public IReadOnlyList<EmbyMediaSource> Preview { get; }
        public PlaybackInfoHandoff? PlaybackInfo { get; }
        public string? PlaybackId { get; }
        public string ItemId { get; }

        public string ItemName { get; }

        public long StartPositionTicks { get; }

        public string MediaSourceId { get; }
        public bool RequireMediaSource { get; }

        public int? AudioStreamIndex { get; }

        public int? SubtitleStreamIndex { get; }
        public string SubtitleLanguage { get; }

        public long RuntimeTicks { get; }

        // A retry keeps the browse handoff identity, never the old PlaybackInfo or signed URLs.
        internal PlaybackLaunchRequest ForRetry(long ticks, PlaybackDescriptor? selection = null) =>
            new PlaybackLaunchRequest(ItemId, ItemName, ticks, selection?.MediaSource.Id ?? MediaSourceId,
                RuntimeTicks,
                audioStreamIndex: selection == null ? AudioStreamIndex : selection.AudioStreamIndex,
                subtitleStreamIndex: selection == null ? SubtitleStreamIndex : selection.SubtitleStreamIndex ?? -1,
                subtitleLanguage: SubtitleLanguage, playbackId: PlaybackId);

        internal PlaybackLaunchRequest WithSource(string sourceId) =>
            sourceId == MediaSourceId ? this : new PlaybackLaunchRequest(ItemId, ItemName, StartPositionTicks,
                sourceId, RuntimeTicks, subtitleStreamIndex: SubtitleStreamIndex == -1 ? -1 : null,
                subtitleLanguage: SubtitleLanguage, playbackId: PlaybackId);
    }
}
