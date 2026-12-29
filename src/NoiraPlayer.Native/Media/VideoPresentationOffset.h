#pragma once

#include <atomic>
#include <cstdint>

namespace winrt::NoiraPlayer::Native::implementation
{
    // This is a presentation preference, never an input to the media clocks.
    // Positive audio delay presents a later video PTS at the same audio time.
    class VideoPresentationOffset
    {
        struct Delays { int32_t SdrMs; int32_t HdrMs; };
        static_assert(std::atomic<Delays>::is_always_lock_free);

    public:
        // The UI publishes a pair atomically. Only the render thread advances it.
        void Set(int32_t sdrMs, int32_t hdrMs) noexcept
        {
            m_delays.store({ Validate(sdrMs), Validate(hdrMs) }, std::memory_order_relaxed);
        }

        int64_t ForFrame(bool hdr, double frameRate) const noexcept
        {
            auto const pair = m_delays.load(std::memory_order_relaxed);
            auto const target = (hdr ? pair.HdrMs : pair.SdrMs) * int64_t{10'000};
            if (target == m_presented) return target;

            // A live change must not create a long audio refill gap or a burst
            // of late drops. Slew by at most 5 ms / 10% of a frame per present.
            // Rechecking a pending frame or dropping it never advances the ramp.
            auto const step = frameRate > 20.0
                ? static_cast<int64_t>(1'000'000.0 / frameRate) : int64_t{50'000};
            if (target > m_presented + step) return m_presented + step;
            if (target < m_presented - step) return m_presented - step;
            return target;
        }

        void Presented(int64_t ticks) noexcept { m_presented = ticks; }
        int64_t AppliedTicks() const noexcept { return m_presented; }

    private:
        static constexpr int32_t Validate(int32_t ms) noexcept
        {
            return ms >= -250 && ms <= 250 && ms % 5 == 0 ? ms : 0;
        }

        std::atomic<Delays> m_delays{ Delays{} };
        int64_t m_presented{};
    };
}
