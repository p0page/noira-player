#pragma once

#include <cmath>
#include <cstdint>

namespace winrt::NoiraPlayer::Native::implementation
{
    struct PresentationCadenceSnapshot
    {
        uint64_t Possible{};
        uint64_t Settled{};
        uint64_t Checked{};
        uint64_t Irregular{};
        uint64_t Conflicts{};
        uint64_t Breaks{};
        uint64_t PairsSettled{};
        uint64_t PairConflicts{};
        uint64_t SingleRefresh{};
        uint64_t TwoRefresh{};
        uint64_t ThreeRefresh{};
        uint64_t OverThree{};
    };

    // Passive 24000/1001 -> 60000/1001 evidence only. The consumer must
    // verify both rates independently before interpreting these counters.
    // Keep no frame history beyond the adjacent interval and no GPU resources.
    class PresentationCadence
    {
    public:
        struct Stamp
        {
            uint64_t Possible{};
            uint64_t Pairs{};
            bool EndsTriplet{};
        };

        Stamp Submitted(int64_t pts, uint64_t pairs) noexcept
        {
            // Same 1.1 ms allowance for quantized PTS as cadence32().
            const bool continuous = m_pts >= 0 && pts >= 0 &&
                std::abs(double(pts - m_pts) - 1.0e7 * 1001 / 24000) <= 11000;
            const bool eligible = continuous && m_previousContinuous;
            if (m_hasPts && !continuous) ++m_total.Breaks;
            if (eligible) ++m_total.Possible;
            m_pts = pts;
            m_hasPts = true;
            m_previousContinuous = continuous;
            return {m_total.Possible, pairs, eligible};
        }

        // Called only for an ID paired with its own refresh timestamp.
        // Settle all windows up to that ID, including skipped feedback. A
        // window is scored only when all three consecutive IDs were seen.
        void Displayed(Stamp stamp, bool adjacent, int64_t ticks, int64_t frequency,
                       uint32_t refresh, uint32_t previousRefresh) noexcept
        {
            m_total.Settled = stamp.Possible;
            m_total.PairsSettled = stamp.Pairs;
            const auto interval = refresh > previousRefresh ? refresh - previousRefresh : 0u;
            const bool agrees = adjacent && interval && frequency > 0 && ticks > 0 &&
                std::abs(double(ticks) * (60000.0 / 1001) / frequency - interval) < 0.5;
            // Count display holds independently. A PTS gap may prevent
            // scoring a 3:2 window, but a four-refresh hold still happened.
            if (adjacent)
            {
                if (!agrees) ++m_total.PairConflicts;
                else if (interval == 1) ++m_total.SingleRefresh;
                else if (interval == 2) ++m_total.TwoRefresh;
                else if (interval == 3) ++m_total.ThreeRefresh;
                else ++m_total.OverThree;
            }
            if (adjacent && m_previousAdjacent && stamp.EndsTriplet)
            {
                if (!m_previousAgrees || !agrees) ++m_total.Conflicts;
                else
                {
                    ++m_total.Checked;
                    if (!((m_previousInterval == 2 && interval == 3) ||
                          (m_previousInterval == 3 && interval == 2))) ++m_total.Irregular;
                }
            }
            m_previousAdjacent = adjacent;
            m_previousAgrees = agrees;
            m_previousInterval = interval;
        }

        PresentationCadenceSnapshot Snapshot() const noexcept { return m_total; }

    private:
        PresentationCadenceSnapshot m_total{};
        int64_t m_pts{-1};
        uint32_t m_previousInterval{};
        bool m_hasPts{}, m_previousContinuous{}, m_previousAdjacent{}, m_previousAgrees{};
    };
}
