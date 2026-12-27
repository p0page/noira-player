#include <cassert>

#include "HdrDisplayRefreshRatePolicy.h"
#include "HdrDisplayModePolicy.h"

using winrt::NoiraPlayer::Native::implementation::HdrDisplayRefreshRatePolicy;
using winrt::NoiraPlayer::Native::implementation::HdmiModeInfo;
using winrt::NoiraPlayer::Native::implementation::RankHdmiMode;

int main()
{
    const HdmiModeInfo dashboard{3840, 2160, 59.94006, false, false, false};
    const HdmiModeInfo hdr60{3840, 2160, 59.94006, false, true, true};
    const HdmiModeInfo hdr24{3840, 2160, 23.976024, false, true, true};
    const HdmiModeInfo hd24{1920, 1080, 23.976024, false, true, true};
    auto rank = [&](HdmiModeInfo mode) { return RankHdmiMode(mode, dashboard, true, 23.976); };
    assert(rank(hdr60).value() < rank(hdr24).value());
    auto const hdrInteger60 = HdmiModeInfo{3840, 2160, 60, false, true, true};
    assert(rank(hdr60).value() < rank(hdrInteger60).value());
    assert(RankHdmiMode(hdr60, dashboard, true, 25).value() <
        RankHdmiMode({3840, 2160, 50, false, true, true}, dashboard, true, 25).value());
    const HdmiModeInfo desktop24{3840, 2160, 23.976024, false, false, false};
    assert(RankHdmiMode(hdr24, desktop24, true, 60));
    assert(RankHdmiMode(hdr24, desktop24, true, 60).value() <
        RankHdmiMode(hdr60, desktop24, true, 60).value());
    assert(!RankHdmiMode(hdr24, {3840, 2160, NAN, false, false, false}, true, 24));
    assert(rank(hdr60).value() < rank(hd24).value());
    // The preference follows the user's output in both directions. Even
    // perfect film cadence at 4K must not outrank a usable 1080p output.
    const HdmiModeInfo dashboard1080{1920, 1080, 59.94006, false, false, false};
    const HdmiModeInfo hd60{1920, 1080, 59.94006, false, true, true};
    auto rank1080 = [&](HdmiModeInfo mode) { return RankHdmiMode(mode, dashboard1080, true, 23.976); };
    assert(rank1080(hd60).value() < rank1080(hd24).value());
    assert(rank1080(hd24).value() < rank1080(hdr60).value());
    assert(rank1080(hd60).value() < rank1080(hdr24).value());
    assert(!rank(dashboard));
    assert(!rank({3840, 2160, 60, false, true, false}));
    assert(!rank({3840, 2160, 60, false, false, true}));
    assert(!rank({3840, 2160, 60, true, true, true}));
    assert(!RankHdmiMode(hdr24, dashboard, true, 0));
    assert(RankHdmiMode(hdr60, dashboard, true, 0));
    assert(RankHdmiMode(hdr60, dashboard, true, 25));
    assert(!RankHdmiMode(hdr60, dashboard, false, 0));
    assert(RankHdmiMode(dashboard, hdr60, false, 0));

    assert(HdrDisplayRefreshRatePolicy::HasUsableVideoFrameRate(23.976));
    assert(HdrDisplayRefreshRatePolicy::HasUsableVideoFrameRate(24.0));
    assert(!HdrDisplayRefreshRatePolicy::HasUsableVideoFrameRate(0.0));

    assert(HdrDisplayRefreshRatePolicy::MatchesVideoFrameRate(23.976024, 23.976));
    assert(HdrDisplayRefreshRatePolicy::MatchesVideoFrameRate(24.0, 23.976));
    assert(HdrDisplayRefreshRatePolicy::MatchesVideoFrameRate(50.0, 25.0));
    assert(HdrDisplayRefreshRatePolicy::MatchesVideoFrameRate(59.94006, 23.976));
    assert(HdrDisplayRefreshRatePolicy::MatchesVideoFrameRate(60.0, 24.0));
    assert(HdrDisplayRefreshRatePolicy::MatchesVideoFrameRate(59.94006, 29.97003));
    assert(HdrDisplayRefreshRatePolicy::MatchesVideoFrameRate(60.0, 30.0));
    assert(HdrDisplayRefreshRatePolicy::MatchesVideoFrameRate(119.88012, 23.976));
    assert(HdrDisplayRefreshRatePolicy::MatchesVideoFrameRate(120.0, 24.0));
    assert(HdrDisplayRefreshRatePolicy::MatchesVideoFrameRate(100.0, 25.0));
    assert(HdrDisplayRefreshRatePolicy::MatchesVideoFrameRate(120.0, 30.0));

    assert(HdrDisplayRefreshRatePolicy::IsBetterRefreshRateForVideo(23.976024, 59.94006, 23.976));
    assert(HdrDisplayRefreshRatePolicy::IsBetterRefreshRateForVideo(24.0, 59.94006, 23.976));
    assert(HdrDisplayRefreshRatePolicy::IsBetterRefreshRateForVideo(24.0, 60.0, 24.0));
    assert(HdrDisplayRefreshRatePolicy::IsBetterRefreshRateForVideo(59.94006, 60.0, 23.976));
    assert(HdrDisplayRefreshRatePolicy::IsBetterRefreshRateForVideo(60.0, 59.94006, 24.0));
    assert(HdrDisplayRefreshRatePolicy::IsBetterRefreshRateForVideo(119.88012, 120.0, 23.976));
    assert(HdrDisplayRefreshRatePolicy::IsBetterRefreshRateForVideo(50.0, 59.94006, 25.0));
    assert(HdrDisplayRefreshRatePolicy::IsBetterRefreshRateForVideo(50.0, 25.0, 25.0));
    assert(HdrDisplayRefreshRatePolicy::IsBetterRefreshRateForVideo(59.94006, 29.97003, 29.97003));
    assert(HdrDisplayRefreshRatePolicy::IsBetterRefreshRateForVideo(60.0, 30.0, 30.0));
    assert(!HdrDisplayRefreshRatePolicy::IsBetterRefreshRateForVideo(59.94006, 23.976024, 23.976));

    assert(HdrDisplayRefreshRatePolicy::SelectSoftwareOnlyRefreshRateSnapshot(23.976) == 23.976024);
    assert(HdrDisplayRefreshRatePolicy::SelectSoftwareOnlyRefreshRateSnapshot(24.0) == 24.0);
    assert(HdrDisplayRefreshRatePolicy::SelectSoftwareOnlyRefreshRateSnapshot(30.0) == 60.0);
    assert(HdrDisplayRefreshRatePolicy::SelectSoftwareOnlyRefreshRateSnapshot(60.0) == 60.0);
    assert(HdrDisplayRefreshRatePolicy::SelectSoftwareOnlyRefreshRateSnapshot(0.0) == 0.0);
}
