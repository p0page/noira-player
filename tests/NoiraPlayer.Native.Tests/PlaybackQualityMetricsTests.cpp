#include <cassert>

#include <chrono>

#include "Media/PlaybackQualityMetrics.h"

using winrt::NoiraPlayer::Native::implementation::PlaybackQualityMetrics;
using winrt::NoiraPlayer::Native::implementation::PlaybackQualityMetricsSnapshot;
using winrt::NoiraPlayer::Native::implementation::PlaybackPresentationIntervalTracker;
using winrt::NoiraPlayer::Native::implementation::VideoRenderPath;
using winrt::NoiraPlayer::Native::implementation::VideoRenderPhaseSample;

int main()
{
    PlaybackPresentationIntervalTracker intervalTracker;
    const auto firstFrameAt = std::chrono::steady_clock::time_point(std::chrono::milliseconds(100));
    const auto secondFrameAt = firstFrameAt + std::chrono::milliseconds(42);
    assert(!intervalTracker.Observe(firstFrameAt).has_value());
    assert(intervalTracker.Observe(secondFrameAt).value() == 42.0);
    intervalTracker.BreakContinuity();
    const auto resumedFirstFrameAt = secondFrameAt + std::chrono::seconds(10);
    assert(!intervalTracker.Observe(resumedFirstFrameAt).has_value());
    assert(intervalTracker.Observe(resumedFirstFrameAt + std::chrono::milliseconds(42)).value() == 42.0);

    PlaybackQualityMetrics metrics;
#ifdef NOIRA_ENABLE_DV5
    metrics.RecordVideoRenderPhaseSample({VideoRenderPath::RgbShader});
    metrics.RecordVideoRenderPhaseSample({VideoRenderPath::RgbShader});
    auto const shader = metrics.Snapshot();
    assert(shader.VideoRenderRgbShaderFrameCount == 2);
    assert(shader.VideoRenderPostProcessFrameCount == 2);
    assert(shader.VideoRenderVideoProcessorFrameCount == 0);
    assert(shader.VideoProcessorSetupCpuSampleCount == 0);
    assert(shader.VideoProcessorPostProcessCpuSampleCount == 0);
    metrics.ResetRuntimeSamplesPreservingOpenTiming();
#endif
    metrics.RecordRenderIntervalMs(10.0);
    metrics.RecordRenderIntervalMs(41.0);
    metrics.RecordRenderIntervalMs(42.0);
    metrics.RecordRenderIntervalMs(100.0);
    metrics.RecordRenderIntervalAfterAudioAheadWaitMs(39.0);
    metrics.RecordRenderIntervalAfterAudioAheadWaitMs(43.0);
    metrics.RecordAudioAheadWaitEndToPresentMs(2.0);
    metrics.RecordAudioAheadWaitEndToPresentMs(7.0);
    metrics.RecordAudioAheadWaitEndToPresentMs(14.0);
    metrics.RecordRenderIntervalAfterNonAudioWaitMs(26.0);
    metrics.RecordRenderIntervalAfterNonAudioWaitMs(34.0);
    metrics.RecordPresentDurationMs(2.0);
    metrics.RecordPresentDurationMs(17.0);
    metrics.RecordPresentDurationMs(34.0);
    metrics.RecordVideoDecodeDurationMs(3.0);
    metrics.RecordVideoDecodeDurationMs(11.0);
    metrics.RecordVideoDecodeDurationMs(23.0);
    metrics.RecordVideoDecodePacketReadDurationMs(0.5);
    metrics.RecordVideoDecodePacketReadDurationMs(1.5);
    metrics.RecordVideoDecodePacketReadDurationMs(2.5);
    metrics.RecordVideoDecodeSendPacketDurationMs(0.25);
    metrics.RecordVideoDecodeSendPacketDurationMs(0.75);
    metrics.RecordVideoDecodeSendPacketDurationMs(1.25);
    metrics.RecordVideoDecodeReceiveFrameDurationMs(2.0);
    metrics.RecordVideoDecodeReceiveFrameDurationMs(8.0);
    metrics.RecordVideoDecodeReceiveFrameDurationMs(18.0);
    metrics.RecordVideoDecodeFrameMaterializeDurationMs(1.0);
    metrics.RecordVideoDecodeFrameMaterializeDurationMs(4.0);
    metrics.RecordVideoDecodeFrameMaterializeDurationMs(9.0);
    metrics.RecordVideoRenderDurationMs(1.0);
    metrics.RecordVideoRenderDurationMs(7.0);
    metrics.RecordVideoRenderDurationMs(19.0);
    metrics.RecordVideoRenderPhaseSample({VideoRenderPath::DirectCopy});
    metrics.RecordVideoRenderPhaseSample({VideoRenderPath::Bgra});
    metrics.RecordVideoRenderPhaseSample({
        VideoRenderPath::VideoProcessor,
        false,
        1.0,
        2.0,
        3.0,
        4.0,
        0.0});
    metrics.RecordVideoRenderPhaseSample({
        VideoRenderPath::VideoProcessor,
        true,
        5.0,
        6.0,
        7.0,
        8.0,
        9.0});
    metrics.RecordVideoRenderPhaseSample({VideoRenderPath::None});
    metrics.RecordAudioAheadWaitMs(4.0, 1.0, 3.0, 100.0, 1);
    metrics.RecordAudioAheadWaitMs(12.0, 3.0, 9.0, 80.0, 2);
    metrics.RecordAudioAheadWaitMs(24.0, 8.0, 16.0, 50.0, 3);
    metrics.RecordAudioAheadWaitPassMs(5.0, 4.0);
    metrics.RecordAudioAheadWaitPassMs(11.0, 6.0);
    metrics.RecordAudioAheadWaitPassMs(20.0, 8.0);

    PlaybackQualityMetrics episodeMetrics;
    auto episodeOversleepMs = episodeMetrics.RecordAudioAheadWaitPassMs(5.0, 10.0);
    episodeOversleepMs += episodeMetrics.RecordAudioAheadWaitPassMs(7.0, 5.0);
    assert(episodeOversleepMs == 2.0);

    PlaybackQualityMetrics explicitOversleepMetrics;
    explicitOversleepMetrics.RecordAudioAheadWaitMs(20.0, 10.0, 7.0, 0.0, 1);
    assert(explicitOversleepMetrics.Snapshot().AudioAheadWaitOversleepMsMax == 7.0);

    PlaybackQualityMetrics longRunVideoProcessorMetrics;
    for (auto index = 0; index < 600; ++index)
    {
        longRunVideoProcessorMetrics.RecordVideoRenderPhaseSample({
            VideoRenderPath::VideoProcessor,
            true,
            1.0,
            2.0,
            3.0,
            4.0,
            5.0});
    }
    auto const longRunVideoProcessorSnapshot = longRunVideoProcessorMetrics.Snapshot();
    assert(longRunVideoProcessorSnapshot.VideoRenderVideoProcessorFrameCount == 600);
    assert(longRunVideoProcessorSnapshot.VideoRenderPostProcessFrameCount == 600);
    assert(longRunVideoProcessorSnapshot.VideoProcessorSetupCpuSampleCount == 600);
    assert(longRunVideoProcessorSnapshot.VideoProcessorViewTargetCpuSampleCount == 600);
    assert(longRunVideoProcessorSnapshot.VideoProcessorClearCpuSampleCount == 600);
    assert(longRunVideoProcessorSnapshot.VideoProcessorBltCpuSampleCount == 600);
    assert(longRunVideoProcessorSnapshot.VideoProcessorPostProcessCpuSampleCount == 600);

    metrics.RecordAudioVideoDriftTicks(200000);
    metrics.RecordAudioVideoDriftTicks(-400000);

    metrics.RenderPasses = 10;
    metrics.DecodedVideoFrames = 4;
    metrics.HardwareDecodedVideoFrames = 3;
    metrics.SoftwareDecodedVideoFrames = 1;
    metrics.RenderedVideoFrames = 3;
    metrics.DroppedVideoFrames = 1;
    metrics.SeekPrerollDroppedFrames = 1;
    metrics.VideoAheadWaitCount = 7;
    metrics.AudioAheadWaitCount = 5;
    metrics.VideoClockWaitCount = 2;
    metrics.VideoStarvedPasses = 2;
    metrics.AudioStarvedPasses = 1;
    metrics.AudioClockTicks = 2'000'000;
    metrics.VideoPositionTicks = 1'800'000;
    metrics.NativeGraphOpenDurationMs = 5000.0;
    metrics.FfmpegOpenInputDurationMs = 4000.0;
    metrics.FfmpegStreamInfoDurationMs = 500.0;
    metrics.NativeStartupSeekDurationMs = 125.0;
    metrics.FfmpegOpenInputBytesRead = 65'536;
    metrics.FfmpegStreamInfoBytesRead = 1'048'576;
    metrics.NativeStartupSeekBytesRead = 16'777'216;
    metrics.NativeFirstFrameTransportBytesRead = 20'000'000;
    metrics.StartupTransportProvider = "instrumented-ffmpeg-avio";
    metrics.StartupTransportCallEvidenceAvailable = true;
    metrics.FfmpegOpenInputTransportCalls = {2, 1, 1200.0, 300.0, 4096};
    metrics.FfmpegOpenInputTransportCalls.Provider = "ffmpeg-builtin";
    metrics.FfmpegOpenInputTransportCalls.EvidenceAvailable = false;
    metrics.FfmpegOpenInputTransportCalls.SizeQueryCalls = 1;
    metrics.FfmpegOpenInputTransportCalls.SizeQueryWaitMs = 75.0;
    metrics.FfmpegOpenInputTransportCalls.DataSeekCalls = 0;
    metrics.FfmpegOpenInputTransportCalls.DataSeekWaitMs = 225.0;
    metrics.FfmpegOpenInputTransportCalls.DataSeekDistanceBytes = 4096;
    metrics.FfmpegOpenInputTransportCalls.ForwardDataSeekCalls = 1;
    metrics.FfmpegOpenInputTransportCalls.BackwardDataSeekCalls = 1;
    metrics.FfmpegOpenInputTransportCalls.NoOpDataSeekCalls = 0;
    metrics.FfmpegOpenInputTransportCalls.ForwardDataSeekWaitMs = 200.0;
    metrics.FfmpegOpenInputTransportCalls.BackwardDataSeekWaitMs = 25.0;
    metrics.FfmpegOpenInputTransportCalls.ForwardDataSeekDistanceBytes = 3072;
    metrics.FfmpegOpenInputTransportCalls.BackwardDataSeekDistanceBytes = 1024;
    metrics.FfmpegStreamInfoTransportCalls = {4, 2, 800.0, 200.0, 8192};
    metrics.FfmpegStreamInfoTransportCalls.Provider = "instrumented-ffmpeg-avio";
    metrics.FfmpegStreamInfoTransportCalls.EvidenceAvailable = true;
    metrics.NativeStartupSeekTransportCalls = {1, 1, 400.0, 100.0, 16384};
    metrics.NativeFirstFrameTransportCalls = {8, 0, 600.0, 0.0, 0};
    metrics.NativeFirstFrameDurationMs = 100.0;
    metrics.NativeFirstFrameDemuxReadDurationMs = 60.0;
    metrics.NativeFirstFramePresentDurationMs = 5.0;
    metrics.NativeFirstFrameDemuxPacketCount = 200;
    metrics.NativeFirstFrameDemuxBytes = 1'000'000;
    metrics.ReadErrorCount = 3;
    metrics.ReadRetryCount = 3;
    metrics.ReadRecoveryCount = 2;
    metrics.MaxConsecutiveReadErrors = 2;
    metrics.LastReadErrorCode = -5;
    metrics.FatalReadErrorCode = 0;
    metrics.LastReadRecoveryDurationMs = 37.5;
    metrics.ContainerStartTimeTicks = 1'400'000;
    metrics.VideoStreamStartTimeTicks = 1'421'333;
    metrics.SeekDemuxTargetTicks = 24'000'000;
    metrics.FirstPresentedPositionTicks = 10'750'000;
    metrics.FramePacingSourceFrameRate = 60.0;
    metrics.LateFrameDropToleranceMs = 41.6667;

    PlaybackQualityMetricsSnapshot snapshot = metrics.Snapshot();

    assert(snapshot.RenderPasses == 10);
    assert(snapshot.DecodedVideoFrames == 4);
    assert(snapshot.HardwareDecodedVideoFrames == 3);
    assert(snapshot.SoftwareDecodedVideoFrames == 1);
    assert(snapshot.RenderedVideoFrames == 3);
    assert(snapshot.DroppedVideoFrames == 1);
    assert(snapshot.SeekPrerollDroppedFrames == 1);
    assert(snapshot.VideoAheadWaitCount == 7);
    assert(snapshot.AudioAheadWaitCount == 5);
    assert(snapshot.VideoClockWaitCount == 2);
    assert(snapshot.VideoStarvedPasses == 2);
    assert(snapshot.AudioStarvedPasses == 1);
    assert(snapshot.RenderIntervalMsP50 >= 41.0);
    assert(snapshot.RenderIntervalMsP95 >= 100.0);
    assert(snapshot.MaxFrameGapMs == 100.0);
    assert(snapshot.RenderIntervalMsP05 <= 10.0);
    assert(snapshot.MinFrameGapMs == 10.0);
    assert(snapshot.RenderIntervalSampleCount == 4);
    assert(snapshot.RenderIntervalOverExpected2MsCount == 3);
    assert(snapshot.RenderIntervalOverExpected4MsCount == 3);
    assert(snapshot.RenderIntervalUnderExpected2MsCount == 1);
    assert(snapshot.RenderIntervalUnderExpected4MsCount == 1);
    assert(snapshot.RenderIntervalAfterAudioAheadWaitSampleCount == 2);
    assert(snapshot.RenderIntervalAfterAudioAheadWaitMsP95 >= 43.0);
    assert(snapshot.RenderIntervalAfterAudioAheadWaitMsMax == 43.0);
    assert(snapshot.AudioAheadWaitEndToPresentSampleCount == 3);
    assert(snapshot.AudioAheadWaitEndToPresentMsP50 >= 7.0);
    assert(snapshot.AudioAheadWaitEndToPresentMsP95 >= 14.0);
    assert(snapshot.AudioAheadWaitEndToPresentMsP99 >= 14.0);
    assert(snapshot.AudioAheadWaitEndToPresentMsMax == 14.0);
    assert(snapshot.RenderIntervalAfterNonAudioWaitSampleCount == 2);
    assert(snapshot.RenderIntervalAfterNonAudioWaitMsP95 >= 34.0);
    assert(snapshot.RenderIntervalAfterNonAudioWaitMsMax == 34.0);
    assert(snapshot.PresentDurationMsP50 >= 2.0);
    assert(snapshot.PresentDurationMsP95 >= 34.0);
    assert(snapshot.PresentDurationMsMax == 34.0);
    assert(snapshot.VideoDecodeDurationMsP50 >= 3.0);
    assert(snapshot.VideoDecodeDurationMsP95 >= 23.0);
    assert(snapshot.VideoDecodeDurationMsMax == 23.0);
    assert(snapshot.VideoDecodePacketReadDurationMsP50 >= 0.5);
    assert(snapshot.VideoDecodePacketReadDurationMsP95 >= 2.5);
    assert(snapshot.VideoDecodeSendPacketDurationMsP50 >= 0.25);
    assert(snapshot.VideoDecodeSendPacketDurationMsP95 >= 1.25);
    assert(snapshot.VideoDecodeReceiveFrameDurationMsP50 >= 2.0);
    assert(snapshot.VideoDecodeReceiveFrameDurationMsP95 >= 18.0);
    assert(snapshot.VideoDecodeFrameMaterializeDurationMsP50 >= 1.0);
    assert(snapshot.VideoDecodeFrameMaterializeDurationMsP95 >= 9.0);
    assert(snapshot.VideoRenderDurationMsP50 >= 1.0);
    assert(snapshot.VideoRenderDurationMsP95 >= 19.0);
    assert(snapshot.VideoRenderDurationMsMax == 19.0);
    assert(snapshot.VideoRenderDirectCopyFrameCount == 1);
    assert(snapshot.VideoRenderVideoProcessorFrameCount == 2);
    assert(snapshot.VideoRenderBgraFrameCount == 1);
    assert(snapshot.VideoRenderRgbShaderFrameCount == 0);
    assert(snapshot.VideoRenderPostProcessFrameCount == 1);
    assert(snapshot.VideoProcessorSetupCpuSampleCount == 2);
    assert(snapshot.VideoProcessorSetupCpuDurationMsP50 == 1.0);
    assert(snapshot.VideoProcessorSetupCpuDurationMsP95 == 5.0);
    assert(snapshot.VideoProcessorSetupCpuDurationMsP99 == 5.0);
    assert(snapshot.VideoProcessorSetupCpuDurationMsMax == 5.0);
    assert(snapshot.VideoProcessorViewTargetCpuSampleCount == 2);
    assert(snapshot.VideoProcessorViewTargetCpuDurationMsP50 == 2.0);
    assert(snapshot.VideoProcessorViewTargetCpuDurationMsP95 == 6.0);
    assert(snapshot.VideoProcessorViewTargetCpuDurationMsP99 == 6.0);
    assert(snapshot.VideoProcessorViewTargetCpuDurationMsMax == 6.0);
    assert(snapshot.VideoProcessorClearCpuSampleCount == 2);
    assert(snapshot.VideoProcessorClearCpuDurationMsP50 == 3.0);
    assert(snapshot.VideoProcessorClearCpuDurationMsP95 == 7.0);
    assert(snapshot.VideoProcessorClearCpuDurationMsP99 == 7.0);
    assert(snapshot.VideoProcessorClearCpuDurationMsMax == 7.0);
    assert(snapshot.VideoProcessorBltCpuSampleCount == 2);
    assert(snapshot.VideoProcessorBltCpuDurationMsP50 == 4.0);
    assert(snapshot.VideoProcessorBltCpuDurationMsP95 == 8.0);
    assert(snapshot.VideoProcessorBltCpuDurationMsP99 == 8.0);
    assert(snapshot.VideoProcessorBltCpuDurationMsMax == 8.0);
    assert(snapshot.VideoProcessorPostProcessCpuSampleCount == 1);
    assert(snapshot.VideoProcessorPostProcessCpuDurationMsP50 == 9.0);
    assert(snapshot.VideoProcessorPostProcessCpuDurationMsP95 == 9.0);
    assert(snapshot.VideoProcessorPostProcessCpuDurationMsP99 == 9.0);
    assert(snapshot.VideoProcessorPostProcessCpuDurationMsMax == 9.0);
    assert(snapshot.AudioAheadWaitDurationMsP50 >= 4.0);
    assert(snapshot.AudioAheadWaitDurationMsP95 >= 24.0);
    assert(snapshot.AudioAheadWaitDurationMsMax == 24.0);
    assert(snapshot.AudioAheadWaitTargetMsP50 >= 1.0);
    assert(snapshot.AudioAheadWaitTargetMsP95 >= 8.0);
    assert(snapshot.AudioAheadWaitTargetMsMax == 8.0);
    assert(snapshot.AudioAheadWaitOversleepMsP50 >= 3.0);
    assert(snapshot.AudioAheadWaitOversleepMsP95 >= 16.0);
    assert(snapshot.AudioAheadWaitOversleepMsMax == 16.0);
    assert(snapshot.AudioAheadWaitFinalDeltaAbsMsP50 >= 50.0);
    assert(snapshot.AudioAheadWaitFinalDeltaAbsMsP95 >= 100.0);
    assert(snapshot.AudioAheadWaitFinalDeltaAbsMsMax == 100.0);
    assert(snapshot.AudioAheadWaitEpisodeCount == 3);
    assert(snapshot.AudioAheadWaitPassesPerEpisodeP50 >= 1.0);
    assert(snapshot.AudioAheadWaitPassesPerEpisodeP95 >= 3.0);
    assert(snapshot.AudioAheadWaitPassesPerEpisodeMax == 3.0);
    assert(snapshot.AudioAheadWaitPassDurationMsP50 >= 5.0);
    assert(snapshot.AudioAheadWaitPassDurationMsP95 >= 20.0);
    assert(snapshot.AudioAheadWaitPassDurationMsMax == 20.0);
    assert(snapshot.AudioAheadWaitPassTargetMsP50 >= 4.0);
    assert(snapshot.AudioAheadWaitPassTargetMsP95 >= 8.0);
    assert(snapshot.AudioAheadWaitPassTargetMsMax == 8.0);
    assert(snapshot.AudioAheadWaitPassOversleepMsP50 >= 1.0);
    assert(snapshot.AudioAheadWaitPassOversleepMsP95 >= 12.0);
    assert(snapshot.AudioAheadWaitPassOversleepMsMax == 12.0);
    assert(snapshot.AudioVideoDriftMsP95 >= 40.0);
    assert(snapshot.AudioVideoDriftMsMax >= 40.0);
    assert(snapshot.AudioClockTicks == 2'000'000);
    assert(snapshot.VideoPositionTicks == 1'800'000);
    assert(snapshot.NativeGraphOpenDurationMs == 5000.0);
    assert(snapshot.FfmpegOpenInputDurationMs == 4000.0);
    assert(snapshot.FfmpegStreamInfoDurationMs == 500.0);
    assert(snapshot.NativeStartupSeekDurationMs == 125.0);
    assert(snapshot.FfmpegOpenInputBytesRead == 65'536);
    assert(snapshot.FfmpegStreamInfoBytesRead == 1'048'576);
    assert(snapshot.NativeStartupSeekBytesRead == 16'777'216);
    assert(snapshot.NativeFirstFrameTransportBytesRead == 20'000'000);
    assert(snapshot.StartupTransportProvider == "instrumented-ffmpeg-avio");
    assert(snapshot.StartupTransportCallEvidenceAvailable);
    assert(snapshot.FfmpegOpenInputTransportCalls.ReadCalls == 2);
    assert(snapshot.FfmpegOpenInputTransportCalls.Provider == "ffmpeg-builtin");
    assert(!snapshot.FfmpegOpenInputTransportCalls.EvidenceAvailable);
    assert(snapshot.FfmpegOpenInputTransportCalls.SizeQueryCalls == 1);
    assert(snapshot.FfmpegOpenInputTransportCalls.SizeQueryWaitMs == 75.0);
    assert(snapshot.FfmpegOpenInputTransportCalls.DataSeekWaitMs == 225.0);
    assert(snapshot.FfmpegOpenInputTransportCalls.DataSeekDistanceBytes == 4096);
    assert(snapshot.FfmpegOpenInputTransportCalls.ForwardDataSeekCalls == 1);
    assert(snapshot.FfmpegOpenInputTransportCalls.BackwardDataSeekCalls == 1);
    assert(snapshot.FfmpegOpenInputTransportCalls.NoOpDataSeekCalls == 0);
    assert(snapshot.FfmpegOpenInputTransportCalls.ForwardDataSeekWaitMs == 200.0);
    assert(snapshot.FfmpegOpenInputTransportCalls.BackwardDataSeekWaitMs == 25.0);
    assert(snapshot.FfmpegOpenInputTransportCalls.ForwardDataSeekDistanceBytes == 3072);
    assert(snapshot.FfmpegOpenInputTransportCalls.BackwardDataSeekDistanceBytes == 1024);
    assert(snapshot.FfmpegStreamInfoTransportCalls.SeekCalls == 2);
    assert(snapshot.FfmpegStreamInfoTransportCalls.Provider == "instrumented-ffmpeg-avio");
    assert(snapshot.FfmpegStreamInfoTransportCalls.EvidenceAvailable);
    assert(snapshot.NativeStartupSeekTransportCalls.SeekDistanceBytes == 16384);
    assert(snapshot.NativeFirstFrameTransportCalls.ReadWaitMs == 600.0);
    assert(snapshot.NativeFirstFrameDurationMs == 100.0);
    assert(snapshot.NativeFirstFrameDemuxReadDurationMs == 60.0);
    assert(snapshot.NativeFirstFramePresentDurationMs == 5.0);
    assert(snapshot.NativeFirstFrameDemuxPacketCount == 200);
    assert(snapshot.NativeFirstFrameDemuxBytes == 1'000'000);
    assert(snapshot.ReadErrorCount == 3);
    assert(snapshot.ReadRetryCount == 3);
    assert(snapshot.ReadRecoveryCount == 2);
    assert(snapshot.MaxConsecutiveReadErrors == 2);
    assert(snapshot.LastReadErrorCode == -5);
    assert(snapshot.FatalReadErrorCode == 0);
    assert(snapshot.LastReadRecoveryDurationMs == 37.5);
    assert(snapshot.ContainerStartTimeTicks == 1'400'000);
    assert(snapshot.VideoStreamStartTimeTicks == 1'421'333);
    assert(snapshot.SeekDemuxTargetTicks == 24'000'000);
    assert(snapshot.FirstPresentedPositionTicks == 10'750'000);
    assert(snapshot.FramePacingSourceFrameRate == 60.0);
    assert(snapshot.LateFrameDropToleranceMs > 41.0);

    metrics.ResetRuntimeSamplesPreservingOpenTiming();
    snapshot = metrics.Snapshot();
    assert(snapshot.RenderPasses == 0);
    assert(snapshot.RenderedVideoFrames == 0);
    assert(snapshot.DroppedVideoFrames == 0 && snapshot.SeekPrerollDroppedFrames == 0);
    // A later seek starts another fresh counter window.
    metrics.DroppedVideoFrames = 100;
    metrics.SeekPrerollDroppedFrames = 96;
    snapshot = metrics.Snapshot();
    assert(snapshot.DroppedVideoFrames == 100 && snapshot.SeekPrerollDroppedFrames == 96);
    metrics.ResetRuntimeSamplesPreservingOpenTiming();
    snapshot = metrics.Snapshot();
    assert(snapshot.DroppedVideoFrames == 0 && snapshot.SeekPrerollDroppedFrames == 0);
    assert(snapshot.NativeGraphOpenDurationMs == 5000.0);
    assert(snapshot.FfmpegOpenInputDurationMs == 4000.0);
    assert(snapshot.FfmpegStreamInfoDurationMs == 500.0);
    assert(snapshot.NativeStartupSeekDurationMs == 125.0);
    assert(snapshot.FfmpegOpenInputBytesRead == 65'536);
    assert(snapshot.FfmpegStreamInfoBytesRead == 1'048'576);
    assert(snapshot.NativeStartupSeekBytesRead == 16'777'216);
    assert(snapshot.NativeFirstFrameTransportBytesRead == 20'000'000);
    assert(snapshot.StartupTransportProvider == "instrumented-ffmpeg-avio");
    assert(snapshot.StartupTransportCallEvidenceAvailable);
    assert(snapshot.FfmpegOpenInputTransportCalls.ReadCalls == 2);
    assert(snapshot.NativeFirstFrameTransportCalls.ReadCalls == 8);
    assert(snapshot.NativeFirstFrameDurationMs == 100.0);
    assert(snapshot.NativeFirstFrameDemuxReadDurationMs == 60.0);
    assert(snapshot.NativeFirstFramePresentDurationMs == 5.0);
    assert(snapshot.NativeFirstFrameDemuxPacketCount == 200);
    assert(snapshot.NativeFirstFrameDemuxBytes == 1'000'000);
    assert(snapshot.ReadErrorCount == 0);
    assert(snapshot.ReadRetryCount == 0);
    assert(snapshot.ReadRecoveryCount == 0);
    assert(snapshot.FatalReadErrorCode == 0);
    assert(snapshot.ContainerStartTimeTicks == 1'400'000);
    assert(snapshot.VideoStreamStartTimeTicks == 1'421'333);
    assert(snapshot.SeekDemuxTargetTicks == -1);
    assert(snapshot.FirstPresentedPositionTicks == -1);

    metrics.Reset();
    snapshot = metrics.Snapshot();
    assert(snapshot.RenderPasses == 0);
    assert(snapshot.HardwareDecodedVideoFrames == 0);
    assert(snapshot.SoftwareDecodedVideoFrames == 0);
    assert(snapshot.VideoAheadWaitCount == 0);
    assert(snapshot.AudioAheadWaitCount == 0);
    assert(snapshot.VideoClockWaitCount == 0);
    assert(snapshot.MaxFrameGapMs == 0.0);
    assert(snapshot.MinFrameGapMs == 0.0);
    assert(snapshot.RenderIntervalSampleCount == 0);
    assert(snapshot.RenderIntervalOverExpected2MsCount == 0);
    assert(snapshot.RenderIntervalOverExpected4MsCount == 0);
    assert(snapshot.RenderIntervalUnderExpected2MsCount == 0);
    assert(snapshot.RenderIntervalUnderExpected4MsCount == 0);
    assert(snapshot.RenderIntervalAfterAudioAheadWaitSampleCount == 0);
    assert(snapshot.RenderIntervalAfterAudioAheadWaitMsMax == 0.0);
    assert(snapshot.AudioAheadWaitEndToPresentSampleCount == 0);
    assert(snapshot.AudioAheadWaitEndToPresentMsMax == 0.0);
    assert(snapshot.RenderIntervalAfterNonAudioWaitSampleCount == 0);
    assert(snapshot.RenderIntervalAfterNonAudioWaitMsMax == 0.0);
    assert(snapshot.PresentDurationMsMax == 0.0);
    assert(snapshot.VideoRenderDirectCopyFrameCount == 0);
    assert(snapshot.VideoRenderVideoProcessorFrameCount == 0);
    assert(snapshot.VideoRenderBgraFrameCount == 0);
    assert(snapshot.VideoRenderPostProcessFrameCount == 0);
    assert(snapshot.VideoProcessorSetupCpuSampleCount == 0);
    assert(snapshot.VideoProcessorSetupCpuDurationMsMax == 0.0);
    assert(snapshot.VideoProcessorViewTargetCpuSampleCount == 0);
    assert(snapshot.VideoProcessorViewTargetCpuDurationMsMax == 0.0);
    assert(snapshot.VideoProcessorClearCpuSampleCount == 0);
    assert(snapshot.VideoProcessorClearCpuDurationMsMax == 0.0);
    assert(snapshot.VideoProcessorBltCpuSampleCount == 0);
    assert(snapshot.VideoProcessorBltCpuDurationMsMax == 0.0);
    assert(snapshot.VideoProcessorPostProcessCpuSampleCount == 0);
    assert(snapshot.VideoProcessorPostProcessCpuDurationMsMax == 0.0);
    assert(snapshot.AudioAheadWaitDurationMsMax == 0.0);
    assert(snapshot.AudioAheadWaitTargetMsMax == 0.0);
    assert(snapshot.AudioAheadWaitOversleepMsMax == 0.0);
    assert(snapshot.AudioAheadWaitFinalDeltaAbsMsMax == 0.0);
    assert(snapshot.AudioAheadWaitEpisodeCount == 0);
    assert(snapshot.AudioAheadWaitPassesPerEpisodeMax == 0.0);
    assert(snapshot.AudioAheadWaitPassDurationMsMax == 0.0);
    assert(snapshot.AudioAheadWaitPassTargetMsMax == 0.0);
    assert(snapshot.AudioAheadWaitPassOversleepMsMax == 0.0);
    assert(snapshot.AudioVideoDriftMsMax == 0.0);
    assert(snapshot.FramePacingSourceFrameRate == 0.0);
    assert(snapshot.LateFrameDropToleranceMs == 0.0);
    assert(snapshot.StartupTransportProvider == "ffmpeg-builtin");
    assert(!snapshot.StartupTransportCallEvidenceAvailable);
    assert(snapshot.FfmpegOpenInputTransportCalls.ReadCalls == 0);
    assert(snapshot.NativeGraphOpenDurationMs == 0.0);
    assert(snapshot.FfmpegOpenInputDurationMs == 0.0);
    assert(snapshot.FfmpegStreamInfoDurationMs == 0.0);
    assert(snapshot.NativeStartupSeekDurationMs == 0.0);
    assert(snapshot.NativeFirstFrameDurationMs == 0.0);
    assert(snapshot.NativeFirstFrameDemuxReadDurationMs == 0.0);
    assert(snapshot.NativeFirstFramePresentDurationMs == 0.0);
    assert(snapshot.NativeFirstFrameDemuxPacketCount == 0);
    assert(snapshot.NativeFirstFrameDemuxBytes == 0);
    assert(snapshot.ReadErrorCount == 0);
    assert(snapshot.ReadRetryCount == 0);
    assert(snapshot.ReadRecoveryCount == 0);
    assert(snapshot.MaxConsecutiveReadErrors == 0);
    assert(snapshot.LastReadErrorCode == 0);
    assert(snapshot.FatalReadErrorCode == 0);
    assert(snapshot.LastReadRecoveryDurationMs == 0.0);

    return 0;
}
