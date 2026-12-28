#pragma once

#include <cstdint>

namespace winrt::NoiraPlayer::Native::implementation
{
    enum class VideoPass { Playback, Open, Seek };

    struct VideoPreroll
    {
        static constexpr int64_t ToleranceTicks = 500'000;
        VideoPass Pass{VideoPass::Playback};
        int64_t DiscardBeforeTicks{};

        static constexpr VideoPreroll ForFirstPass(
            VideoPass pass, int64_t targetTicks, bool hardwareHevc, bool packetReplay) noexcept
        {
            if (pass == VideoPass::Playback || targetTicks <= 0 || !hardwareHevc || packetReplay)
                return {};
            // Leave one full tolerance window before the earliest landing picture.
            return { pass, targetTicks - 2 * ToleranceTicks };
        }

        constexpr bool CanSkipNonReference(bool d3d11, bool dolbyVision) const noexcept
        {
            // On open the decoder can still be negotiating hardware output.
            // Recheck after processing each packet's Dolby Vision side data.
            return DiscardBeforeTicks > 0 &&
                (Pass == VideoPass::Seek || (Pass == VideoPass::Open && d3d11 && !dolbyVision));
        }
    };
}
