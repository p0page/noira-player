#pragma once
#include <algorithm>
#include <array>
#include <atomic>
#include <cstdint>
#include <cstring>
#include <memory>
#include <new>

namespace winrt::NoiraPlayer::Native::implementation
{
    // Demux-thread only. One immutable representation per SecureMediaStream.
    // Retain the start of expensive ranges, never an entire rolling movie.
    class SeekHistory
    {
    public:
        static constexpr uint32_t MiB = 1024 * 1024;
        static constexpr uint32_t Span = 16 * MiB;
        static constexpr uint32_t Capacity = 6 * Span;

        SeekHistory() = default;
        SeekHistory(SeekHistory const&) = delete;
        SeekHistory& operator=(SeekHistory const&) = delete;
        ~SeekHistory() { Reset(); }

        static uint32_t Total() noexcept { return s_total.load(); }
        void Reset() noexcept
        {
            if (!m_stamp) return;
            m_active = nullptr;
            m_stamp = 0;
            for (auto& entry : m_entries)
            {
                if (!entry.Data) continue;
                entry = {};
                s_total.fetch_sub(Span);
            }
        }

        // A hit is only a proposal. The caller must validate a matching 206
        // at the returned boundary before reading any historical bytes.
        uint32_t Select(int64_t position, int64_t size, bool allowed) noexcept
        {
            m_active = nullptr;
            if (!allowed) { Reset(); return 0; }
            if (position < 0 || position >= size || size - position <= Span) return 0;
            for (auto& entry : m_entries)
            {
                if (entry.Data && entry.Start == position)
                {
                    m_active = &entry;
                    entry.Stamp = ++m_stamp;
                    if (entry.Length < MiB) entry.Length = 0;
                    return entry.Length;
                }
            }
            auto& entry = *std::min_element(m_entries.begin(), m_entries.end(),
                [](auto const& a, auto const& b) { return a.Stamp < b.Stamp; });
            if (!entry.Data)
            {
                auto total = Total();
                do
                {
                    if (total > Capacity - Span) return 0;
                } while (!s_total.compare_exchange_weak(total, total + Span));
                entry.Data.reset(new (std::nothrow) uint8_t[Span]);
                if (!entry.Data) { s_total.fetch_sub(Span); return 0; }
            }
            entry.Start = position;
            entry.Length = 0;
            entry.Stamp = ++m_stamp;
            m_active = &entry;
            return 0;
        }

        void Record(int64_t position, uint8_t const* data, uint32_t count) noexcept
        {
            if (!m_active || position < m_active->Start ||
                position - m_active->Start != m_active->Length) return;
            auto n = (std::min)(count, Span - m_active->Length);
            if (!n) return;
            std::memcpy(m_active->Data.get() + m_active->Length, data, n);
            m_active->Length += n;
        }

        uint32_t Copy(int64_t position, uint8_t* data, uint32_t count) const noexcept
        {
            if (!m_active || position < m_active->Start || position - m_active->Start >= m_active->Length)
                return 0;
            auto offset = static_cast<uint32_t>(position - m_active->Start);
            auto n = (std::min)(count, m_active->Length - offset);
            std::memcpy(data, m_active->Data.get() + offset, n);
            return n;
        }

    private:
        struct Entry
        {
            std::unique_ptr<uint8_t[]> Data;
            int64_t Start{};
            uint32_t Length{};
            uint64_t Stamp{};
        };
        inline static std::atomic<uint32_t> s_total{};
        std::array<Entry, Capacity / Span> m_entries{};
        Entry* m_active{};
        uint64_t m_stamp{};
    };
}
