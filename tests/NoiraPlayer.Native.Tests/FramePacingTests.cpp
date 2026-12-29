#include <cassert>

#include "Media/FramePacing.h"
#include "Media/VideoPresentationOffset.h"

using winrt::NoiraPlayer::Native::implementation::PlaybackFramePacing;
using winrt::NoiraPlayer::Native::implementation::SustainedVideoLateness;
using winrt::NoiraPlayer::Native::implementation::VideoPresentationOffset;

namespace
{
    void CheckPresentationOffset(double rate)
    {
        VideoPresentationOffset offset;
        assert(offset.ForFrame(false, rate) == 0 && offset.ForFrame(true, rate) == 0);
        offset.Set(251, -254);
        assert(offset.ForFrame(false, rate) == 0 && offset.ForFrame(true, rate) == 0);
        offset.Set(-250, 250);
        auto const period = static_cast<int64_t>(10'000'000.0 / rate);
        for (auto hdr : {true, false})
        {
            auto const goal = hdr ? 2'500'000 : -2'500'000;
            auto const previous = offset.AppliedTicks();
            auto next = offset.ForFrame(hdr, rate);
            assert(hdr ? next > previous : next < previous);
            // Waiting, rechecking or dropping the same candidate cannot compound a step.
            for (int i = 0; i < 50; ++i) assert(offset.ForFrame(hdr, rate) == next);
            assert(offset.AppliedTicks() == previous);
            for (int i = 0; i < 700; ++i)
            {
                next = offset.ForFrame(hdr, rate);
                auto const change = next - offset.AppliedTicks();
                assert(change <= 50'000 && change >= -50'000);
                assert(change <= period / 10 && change >= -period / 10);
                offset.Presented(next);
            }
            assert(offset.AppliedTicks() == goal);

            // A deliberate offset must neither be "repaired" as sustained lag,
            // nor hide a new discontinuity relative to that offset.
            SustainedVideoLateness late;
            for (int i = 0; i < 120; ++i)
            {
                auto const rawAudio = 100'000'000 + i * period;
                auto const frame = rawAudio + goal;
                auto const target = rawAudio + offset.ForFrame(hdr, rate);
                assert(!PlaybackFramePacing::ShouldWaitForAudio(frame, target, true));
                assert(!PlaybackFramePacing::ShouldDropLateFrame(frame, target, true, rate));
                assert(!late.ShouldCatchUp(frame, target, true, rate));
                for (auto gap : {5'000'000, 15'000'000, 100'000'000})
                {
                    assert(PlaybackFramePacing::ShouldDropLateFrame(frame, target + gap, true, rate));
                    assert(PlaybackFramePacing::ShouldWaitForAudio(frame + gap, target, true));
                }
            }
        }
        offset.Presented(0); // seek resets only the ramp
        assert(offset.ForFrame(true, rate) > 0);
        offset.Set(0, 0);
        assert(offset.ForFrame(true, rate) == 0);
    }

    // Present returns once per 23.976 Hz refresh. Advancing both clocks
    // equally will never cross the usual 2.5-frame late threshold.
    void CheckLockedCadence(int64_t initialLead, int expectedDrops)
    {
        constexpr int64_t period = 417'083;
        constexpr double rate = 24000.0 / 1001.0;
        SustainedVideoLateness lateness;
        auto video = int64_t{0};
        int drops = 0;
        for (int refresh = 0; refresh < 240; ++refresh)
        {
            auto const audio = refresh * period + initialLead;
            auto const next = video + period;
            auto const decision = audio + 50'000; // normal render-loop delay
            assert(!PlaybackFramePacing::ShouldDropLateFrame(next, decision, true, rate));
            if (lateness.ShouldCatchUp(next, decision, true, rate))
            {
                assert(refresh >= 8 && refresh < 24);
                video += period;
                ++drops;
            }
            video += period;
            if (refresh >= 24) assert(audio + period - video <= period);
        }
        assert(drops == expectedDrops);
    }

    // Simulate ninety seconds at the source refresh rate, including a missed
    // display deadline mid-playback. Jitter in the sampled audio clock must
    // not produce repeated corrections once the missing frames are recovered.
    void CheckMissedRefresh(int missed)
    {
        constexpr int64_t period = 417'083;
        constexpr double rate = 24000.0 / 1001.0;
        constexpr int stall = 240;
        SustainedVideoLateness lateness;
        int64_t video = 0;
        int skips = 0;
        for (int i = 0; i < 2160; ++i)
        {
            // The audio clock advances through the missed refreshes.
            auto const audio = (i + (i >= stall ? missed : 0)) * period + 200'000 +
                (i % 7 - 3) * 10'000;
            auto const decision = audio + 50'000;
            auto next = video + period;
            assert(!PlaybackFramePacing::ShouldDropLateFrame(next, decision, true, rate));
            if (PlaybackFramePacing::ShouldWaitForAudio(next, decision, true))
            {
                lateness.Reset();
            }
            else if (lateness.ShouldCatchUp(next, decision, true, rate))
            {
                assert(i >= stall + 8 && i < stall + 24);
                next += period;
                ++skips;
            }
            video = next;
            if (i < stall || i >= stall + 24)
            {
                auto const leadAfterPresent = audio + period - video;
                assert(leadAfterPresent >= 170'000 && leadAfterPresent <= 230'000);
            }
        }
        assert(skips == missed);
    }

    void CheckSustainedLateness()
    {
        CheckLockedCadence(1'190'000, 2);
        CheckLockedCadence(1'120'000, 2);
        CheckLockedCadence(600'000, 1);
        CheckLockedCadence(200'000, 0);
        CheckMissedRefresh(0);
        CheckMissedRefresh(1);
        CheckMissedRefresh(2);

        SustainedVideoLateness lateness;
        constexpr int64_t period = 400'000;
        auto ticks = int64_t{0};
        auto late = [&] {
            ticks += period;
            return lateness.ShouldCatchUp(ticks, ticks + 350'000, true, 25);
        };
        auto brief = [&] {
            for (int n = 0; n < 8; ++n) assert(!late());
        };
        brief();
        lateness.Reset(); // seek, pause or track change
        brief();
        assert(!lateness.ShouldCatchUp(ticks + period, ticks + 800'000, false, 25));
        brief();
        assert(!lateness.ShouldCatchUp(ticks + period, ticks + 800'000, true, 0));
        brief();
        ticks += period;
        assert(!lateness.ShouldCatchUp(ticks, ticks + 100'000, true, 25));
        brief();
        ticks += 5 * period; // discontinuity cannot finish an old window
        brief();
        assert(late());
        brief(); // each further correction must earn another full window

        lateness.Reset();
        for (int i = 1; i <= 120; ++i)
        {
            // A frozen clock, repeated PTS or less than half a frame of
            // lateness cannot trigger a skip even over many render passes.
            assert(!lateness.ShouldCatchUp(0, 350'000, true, 25));
        }
        lateness.Reset();
        for (int i = 1; i <= 120; ++i)
            assert(!lateness.ShouldCatchUp(i * period, i * period + 200'000, true, 25));

        // Audio advances with a repeated video PTS, or video advances with
        // a stationary audio clock. Neither represents sustained playback.
        lateness.Reset();
        for (int i = 1; i <= 120; ++i)
            assert(!lateness.ShouldCatchUp(period, i * period + 300'000, true, 25));
        lateness.Reset();
        for (int i = 1; i <= 120; ++i)
            assert(!lateness.ShouldCatchUp(i * period, 121 * period, true, 25));
        lateness.Reset();
        for (int i = 0; i < 15; ++i)
            assert(!lateness.ShouldCatchUp(i * 166'667, i * 166'667 + 150'000, true, 60));
        assert(lateness.ShouldCatchUp(15 * 166'667, 15 * 166'667 + 150'000, true, 60));
    }
}

int main()
{
    for (auto rate : {24000.0 / 1001.0, 25.0, 60.0, 120.0}) CheckPresentationOffset(rate);
    CheckSustainedLateness();
    assert(PlaybackFramePacing::RenderLoopWait().count() <= 5);
    assert(PlaybackFramePacing::ShouldUseRenderLoopTimer(PlaybackFramePacing::RenderLoopWait()));

    assert(PlaybackFramePacing::ShouldWaitForAudio(1'500'000, 1'000'000, true));
    assert(!PlaybackFramePacing::ShouldWaitForAudio(1'050'000, 1'000'000, true));
    assert(!PlaybackFramePacing::ShouldWaitForAudio(1'130'000, 1'000'000, true));
    assert(PlaybackFramePacing::ShouldWaitForAudio(1'130'001, 1'000'000, true));
    assert(!PlaybackFramePacing::ShouldWaitForAudio(1'500'000, 1'000'000, false));
    assert(PlaybackFramePacing::AudioAheadWaitDuration(1'333'333, 1'000'000, true).count() == 20'333);
    assert(PlaybackFramePacing::AudioAheadWaitDuration(1'050'000, 1'000'000, true).count() == 0);
    assert(PlaybackFramePacing::AudioAheadWaitDuration(1'130'000, 1'000'000, true).count() == 0);
    assert(PlaybackFramePacing::AudioAheadWaitDuration(1'333'333, 1'000'000, false).count() == 0);
    assert(PlaybackFramePacing::AudioAheadWaitDuration(2'129'990, 1'000'000, true).count() == 99'999);
    assert(PlaybackFramePacing::AudioAheadWaitDuration(51'000'000, 1'000'000, true).count() == 100'000);
    assert(PlaybackFramePacing::AudioAheadWaitDuration(51'000'000, 1'000'000, false).count() == 0);
    assert(PlaybackFramePacing::AccumulateAudioAheadWaitTargetMs(0.0, std::chrono::microseconds(20'000)) == 20.0);
    assert(PlaybackFramePacing::AccumulateAudioAheadWaitTargetMs(20.0, std::chrono::microseconds(5'500)) == 25.5);
    assert(PlaybackFramePacing::AccumulateAudioAheadWaitTargetMs(-1.0, std::chrono::microseconds(5'000)) == 5.0);
    assert(PlaybackFramePacing::AccumulateAudioAheadWaitTargetMs(20.0, std::chrono::microseconds(0)) == 20.0);
    assert(PlaybackFramePacing::AccumulateAudioAheadWaitTargetMs(20.0, std::chrono::microseconds(-5'000)) == 20.0);

    auto completedEpisodeGeneration = uint64_t{7};
    auto currentEpisodeGeneration = completedEpisodeGeneration;
    assert(PlaybackFramePacing::ShouldRecordAudioAheadWaitPass(
        completedEpisodeGeneration,
        currentEpisodeGeneration,
        true));
    ++currentEpisodeGeneration;
    assert(!PlaybackFramePacing::ShouldRecordAudioAheadWaitPass(
        completedEpisodeGeneration,
        currentEpisodeGeneration,
        true));
    assert(!PlaybackFramePacing::ShouldRecordAudioAheadWaitPass(
        currentEpisodeGeneration,
        currentEpisodeGeneration,
        false));

    assert(PlaybackFramePacing::ShouldDropLateFrame(1'000'000, 2'100'001, true));
    assert(!PlaybackFramePacing::ShouldDropLateFrame(1'000'000, 1'800'000, true));
    assert(!PlaybackFramePacing::ShouldDropLateFrame(1'000'000, 2'100'001, false));

    assert(PlaybackFramePacing::LateFrameDropToleranceTicks(0.0) ==
        PlaybackFramePacing::VideoDropToleranceTicks);
    assert(PlaybackFramePacing::LateFrameDropToleranceTicks(23.976) > 1'000'000);
    assert(PlaybackFramePacing::LateFrameDropToleranceTicks(60.0) < 500'000);

    assert(PlaybackFramePacing::ShouldDropLateFrame(1'000'000, 1'500'001, true, 60.0));
    assert(!PlaybackFramePacing::ShouldDropLateFrame(1'000'000, 1'350'000, true, 60.0));
    assert(!PlaybackFramePacing::ShouldDropLateFrame(1'000'000, 1'500'001, false, 60.0));

    assert(PlaybackFramePacing::ShouldWaitForVideoClock(1'000'000, 0, 800'000));
    assert(!PlaybackFramePacing::ShouldWaitForVideoClock(1'000'000, 0, 950'000));
    assert(!PlaybackFramePacing::ShouldWaitForVideoClock(0, 0, 0));
    assert(PlaybackFramePacing::VideoClockWaitDuration(1'000'000, 0, 800'000).count() == 10'000);
    assert(PlaybackFramePacing::VideoClockWaitDuration(2'000'000, 0, 0).count() == 10'000);
    assert(PlaybackFramePacing::VideoClockWaitDuration(1'000'000, 0, 950'000).count() == 0);
    assert(PlaybackFramePacing::VideoClockWaitDuration(0, 0, 0).count() == 0);
}
