#pragma once
#include <algorithm>
#include <atomic>
#include <chrono>
#include <cstdint>
#include <memory>

namespace winrt::NoiraPlayer::Native::implementation
{
    // Immutable ownership for one open. The graph posts flags only; no WinRT
    // queries or buffer mutex on the audio, presentation or UI threads.
    struct ReadAheadSignals
    {
        std::atomic<bool> Presented{}, Paused{};
        std::atomic<uint64_t> BitRate{};
    };

    struct ReadAheadBudget
    {
        uint64_t Limit{}, Used{}, ReserveFloor{};
        uint32_t DeviceMiB{32};
        bool High{}, Over{};
    };

    class ReadAheadPolicy
    {
    public:
        static constexpr uint32_t MB = 1024u * 1024u;
        using Clock = std::chrono::steady_clock;
        static uint32_t Demand(uint64_t bitrate) noexcept
        {
            if (!bitrate) return 32;
            for (auto size : {32u, 64u}) if (bitrate <= size * MB * 8ull / 20) return size;
            return 128;
        }

        static uint32_t Target(ReadAheadBudget b, uint64_t rate, uint32_t owned) noexcept
        {
            if (b.Over) return 0;
            uint64_t limit = (std::min)(b.DeviceMiB, Demand(rate)) * MB;
            if (b.High || !b.Limit || b.Limit == UINT64_MAX || !b.Used)
                limit = (std::min<uint64_t>)(limit, 32 * MB);
            if (b.Limit && b.Limit != UINT64_MAX && b.Used)
            {
                auto reserve = (std::max<uint64_t>)({128 * MB, b.Limit / 100 * 15, b.ReserveFloor});
                auto ceiling = b.Limit > reserve ? b.Limit - reserve : 0;
                uint64_t credited = (std::min<uint64_t>)(owned, b.Used);
                uint64_t allowed = b.Used <= ceiling ? credited + (ceiling - b.Used) / 2 :
                    credited - (std::min)(credited, b.Used - ceiling);
                limit = (std::min)(limit, allowed);
            }
            for (auto tier : {128u,64u,32u,16u,8u}) if (tier * MB <= limit) return tier * MB;
            return 0;
        }

        uint32_t Update(uint32_t target, bool presented, Clock::time_point now) noexcept
        {
            if (target < 32 * MB) m_constrained = true;
            if (presented && !m_opened)
            {
                m_opened = true;
                if (!m_constrained) m_ceiling = target;
            }
            if (!presented) target = (std::min)(target, 32 * MB);
            if (target <= m_ceiling)
            {
                m_ceiling = target;
                m_recovering = false;
            }
            else if (!m_recovering)
            {
                m_since = now;
                m_recovering = true;
            }
            else if (now - m_since >= std::chrono::seconds(10))
            {
                m_ceiling = (std::min)(target, (std::max)(8 * MB, m_ceiling * 2));
                m_since = now;
            }
            return m_ceiling;
        }

        // 0 = unrestricted, 30 = 3x, 15 = 1.5x. Exit thresholds are distinct
        // from entry thresholds to avoid changing speed on every small read.
        uint32_t Pace(uint32_t used, uint32_t target) noexcept
        {
            uint64_t percent = target ? uint64_t(used) * 100 / target : 0;
            if (percent < 25) m_pace = 0;
            else if (percent >= 80) m_pace = 15;
            else if (m_pace == 15 && percent < 65) m_pace = 30;
            else if (!m_pace && percent >= 50) m_pace = 30;
            return m_pace;
        }

        // Partial reads often carry less than one millisecond of media.
        // Accumulate the fractional deadlines, including time spent in I/O.
        // Bound both the credit from timer overshoot and each individual wait.
        uint32_t Delay(uint32_t bytes, uint64_t rate, uint32_t pace,
            Clock::time_point started, Clock::time_point now) noexcept
        {
            using namespace std::chrono;
            if (!pace || !rate || m_lastPace != pace || m_due < started - milliseconds(20))
                m_due = started;
            m_lastPace = pace;
            if (!pace || !rate) return 0;
            auto nanos = uint64_t(bytes) * 80000000000ull / rate / pace;
            m_due += nanoseconds((std::min<uint64_t>)(50000000, nanos));
            auto ms = duration_cast<milliseconds>(m_due - now).count();
            return ms < 5 ? 0 : static_cast<uint32_t>((std::min<int64_t>)(50, ms));
        }

    private:
        Clock::time_point m_due{};
        uint32_t m_lastPace{};
        uint32_t m_ceiling{32 * MB}, m_pace{};
        Clock::time_point m_since{};
        bool m_recovering{}, m_opened{}, m_constrained{};
    };
}
