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

    // Lower ranks win. A compatible 4K60 mode beats switching to 1080p24
    // solely to match film cadence. Display Hz is never treated as film fps.
    using HdmiModeRank = std::tuple<bool, int64_t, double, double>;

    inline std::optional<HdmiModeRank> RankHdmiMode(
        HdmiModeInfo const& mode, HdmiModeInfo const& current, bool hdr, double fps) noexcept
    {
        if (mode.Stereo != current.Stereo || mode.Bt2020 != hdr || (hdr && !mode.SupportsPq) ||
            !mode.Width || !mode.Height || !std::isfinite(mode.Refresh) || mode.Refresh <= 0)
            return std::nullopt;

        const auto weight = HdrDisplayRefreshRatePolicy::RefreshWeight(mode.Refresh, fps);
        const auto delta = std::fabs(mode.Refresh - current.Refresh);
        if (weight == HdrDisplayRefreshRatePolicy::NoMatchWeight && delta > 0.1)
            return std::nullopt;

        return HdmiModeRank{
            mode.Width != current.Width || mode.Height != current.Height,
            -static_cast<int64_t>(mode.Width) * mode.Height, weight, delta};
    }
}
