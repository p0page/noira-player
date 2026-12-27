#pragma once

#include "HdrDisplayRefreshRatePolicy.h"
#include <cstdint>
#include <optional>
#include <tuple>

namespace winrt::NoiraPlayer::Native::implementation
{
    struct HdmiModeInfo
    {
        uint32_t Width;
        uint32_t Height;
        double Refresh;
        bool Stereo;
        bool Bt2020;
        bool SupportsPq;
    };

    // HDR changes colour space. Keep the user's resolution and timing if
    // possible. Film cadence only breaks ties between fallback timings.
    using HdmiModeRank = std::tuple<bool, int64_t, bool, double, double>;

    inline std::optional<HdmiModeRank> RankHdmiMode(
        HdmiModeInfo const& mode, HdmiModeInfo const& current, bool hdr, double fps) noexcept
    {
        if (mode.Stereo != current.Stereo || mode.Bt2020 != hdr || (hdr && !mode.SupportsPq) ||
            !mode.Width || !mode.Height || !std::isfinite(mode.Refresh) || mode.Refresh <= 0 ||
            !std::isfinite(current.Refresh) || current.Refresh <= 0)
            return std::nullopt;

        const auto weight = HdrDisplayRefreshRatePolicy::RefreshWeight(mode.Refresh, fps);
        const auto delta = std::fabs(mode.Refresh - current.Refresh);
        if (weight == HdrDisplayRefreshRatePolicy::NoMatchWeight && delta > 0.1)
            return std::nullopt;

        return HdmiModeRank{
            mode.Width != current.Width || mode.Height != current.Height,
            -static_cast<int64_t>(mode.Width) * mode.Height,
            delta > 0.1, delta <= 0.1 ? delta : weight, delta};
    }
}
