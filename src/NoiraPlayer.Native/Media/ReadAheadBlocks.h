#pragma once

#include <algorithm>
#include <atomic>
#include <cstdint>
#include <cstring>
#include <deque>
#include <memory>
#include <stdexcept>

namespace winrt::NoiraPlayer::Native::implementation
{
    // The producer reserves storage BEFORE issuing ReadAsync. The consumer
    // cannot pop the reserved tail until Commit has published those bytes.
    class ReadAheadBlocks
    {
        struct Block
        {
            uint32_t Size;
            uint32_t Begin{};
            uint32_t End{};
            std::unique_ptr<uint8_t[]> Data;
            explicit Block(uint32_t bytes)
                : Size(bytes), Data(std::make_unique_for_overwrite<uint8_t[]>(bytes)) {}
        };
        inline static std::atomic<uint32_t> s_total{};
        std::deque<Block> m_blocks;
        uint32_t m_bytes{};
        uint32_t m_allocated{};
        uint32_t m_pending{};

    public:
        static constexpr uint32_t MiB = 1024 * 1024;
        ReadAheadBlocks() = default;
        ReadAheadBlocks(ReadAheadBlocks const&) = delete;
        ReadAheadBlocks& operator=(ReadAheadBlocks const&) = delete;
        ~ReadAheadBlocks() { Clear(); }

        void Clear() noexcept
        {
            m_blocks.clear();
            s_total.fetch_sub(m_allocated);
            m_allocated = m_bytes = m_pending = 0;
        }

        uint32_t Used() const noexcept { return m_bytes; }
        uint32_t Allocated() const noexcept { return m_allocated; }
        static uint32_t Total() noexcept { return s_total.load(); }

        uint32_t Reserve(uint32_t request, uint32_t target, uint32_t processCap, int64_t left) noexcept
        {
            if (!request || !target || left <= 0 || m_pending || m_bytes >= target ||
                m_allocated > target || Total() > processCap) return 0;
            if (m_blocks.empty() || m_blocks.back().End == m_blocks.back().Size)
            {
                auto size = static_cast<uint32_t>((std::min<int64_t>)(
                    (std::min)(MiB, target - m_allocated), left));
                if (!size || size > processCap) return 0;
                auto previous = Total();
                do
                {
                    if (previous > processCap - size) return 0;
                } while (!s_total.compare_exchange_weak(previous, previous + size));
                try { m_blocks.emplace_back(size); }
                catch (...)
                {
                    s_total.fetch_sub(size);
                    return 0;
                }
                m_allocated += size;
            }
            auto const& tail = m_blocks.back();
            m_pending = (std::min)({ request, tail.Size - tail.End, target - m_bytes });
            return m_pending;
        }

        void Commit(uint8_t const* data, uint32_t bytes)
        {
            if (!bytes || bytes > m_pending) throw std::logic_error("Invalid read-ahead length");
            auto& tail = m_blocks.back();
            std::memcpy(tail.Data.get() + tail.End, data, bytes);
            tail.End += bytes;
            m_bytes += bytes;
            m_pending = 0;
        }

        uint32_t Consume(uint8_t* data, uint32_t length) noexcept
        {
            auto const bytes = (std::min)(length, m_bytes);
            uint32_t offset{};
            while (offset < bytes)
            {
                auto& head = m_blocks.front();
                auto n = (std::min)(bytes - offset, head.End - head.Begin);
                if (data) std::memcpy(data + offset, head.Data.get() + head.Begin, n);
                offset += n;
                head.Begin += n;
                if (head.Begin == head.End && (m_blocks.size() > 1 || !m_pending))
                {
                    auto size = head.Size;
                    m_blocks.pop_front();
                    m_allocated -= size;
                    s_total.fetch_sub(size);
                }
            }
            m_bytes -= bytes;
            return bytes;
        }
    };
}
