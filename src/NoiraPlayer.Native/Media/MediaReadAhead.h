#pragma once

#include <winrt/Windows.Storage.Streams.h>
#include <algorithm>
#include <chrono>
#include <cstring>
#include <condition_variable>
#include <memory>
#include <mutex>
#include <cstdint>

namespace winrt::NoiraPlayer::Native::implementation
{
    // Each HTTP response has its own bounded producer. The consumer alone
    // advances the AVIO byte position. No callback touches the demuxer.
    class MediaReadAhead
    {
        using Stream = Windows::Storage::Streams::IInputStream;
        static constexpr uint32_t Chunk = 64 * 1024;
        // About 6.7 s for a 40 Mbit/s title. No startup wait for a full ring.
        static constexpr uint32_t MaxCapacity = 32 * 1024 * 1024;

        struct State
        {
            explicit State(int64_t remaining) : Left(remaining),
                Capacity(static_cast<uint32_t>((std::min<int64_t>)(MaxCapacity, remaining))),
                Ring(std::make_unique_for_overwrite<uint8_t[]>(Capacity)) {}
            std::mutex Mutex;
            std::condition_variable Ready;
            int64_t Left;
            uint32_t const Capacity;
            std::unique_ptr<uint8_t[]> Ring;
            uint32_t Head{0};
            uint32_t Used{0};
            bool Running{false};
            bool Stopped{false};
            bool Failed{false};
            Windows::Foundation::IAsyncInfo Pending{nullptr};
        };

        std::shared_ptr<State> m_state;

        static winrt::fire_and_forget Fill(std::shared_ptr<State> state, Stream stream)
        {
            try
            {
                co_await winrt::resume_background();
                Windows::Storage::Streams::Buffer buffer(Chunk);
                for (;;)
                {
                    uint32_t count;
                    {
                        std::lock_guard lock(state->Mutex);
                        if (state->Stopped || !state->Left || state->Capacity - state->Used < (std::min<int64_t>)(Chunk, state->Left))
                        {
                            state->Running = false;
                            co_return;
                        }
                        count = static_cast<uint32_t>((std::min<int64_t>)(Chunk, state->Left));
                    }
                    auto read = stream.ReadAsync(buffer, count, Windows::Storage::Streams::InputStreamOptions::Partial);
                    {
                        std::unique_lock lock(state->Mutex);
                        if (state->Stopped)
                        {
                            lock.unlock();
                            read.Cancel();
                            co_return;
                        }
                        state->Pending = read.as<Windows::Foundation::IAsyncInfo>();
                    }
                    auto part = co_await read;
                    auto n = part.Length();
                    if (!n || n > count) throw winrt::hresult_error(E_FAIL);
                    {
                        std::lock_guard lock(state->Mutex);
                        state->Pending = nullptr;
                        if (state->Stopped) co_return;
                        auto tail = (state->Head + state->Used) % state->Capacity;
                        auto first = (std::min)(n, state->Capacity - tail);
                        std::memcpy(state->Ring.get() + tail, part.data(), first);
                        std::memcpy(state->Ring.get(), part.data() + first, n - first);
                        state->Used += n;
                        state->Left -= n;
                    }
                    state->Ready.notify_one();
                }
            }
            catch (...)
            {
                std::lock_guard lock(state->Mutex);
                state->Pending = nullptr;
                state->Failed = true;
                state->Ready.notify_one();
            }
        }

    public:
        explicit MediaReadAhead(int64_t length) : m_state(std::make_shared<State>(length)) {}
        ~MediaReadAhead()
        {
            Windows::Foundation::IAsyncInfo pending{nullptr};
            {
                std::lock_guard lock(m_state->Mutex);
                m_state->Stopped = true;
                pending = std::move(m_state->Pending);
            }
            if (pending) try { pending.Cancel(); } catch (...) {}
        }

        uint32_t Read(Stream const& stream, uint8_t* data, uint32_t length,
            AVIOInterruptCB interrupt, std::chrono::seconds timeout)
        {
            auto& state = *m_state;
            auto deadline = std::chrono::steady_clock::now() + timeout;
            std::unique_lock lock(state.Mutex);
            if (!state.Running && !state.Failed && state.Left && state.Capacity - state.Used >= (std::min<int64_t>)(Chunk, state.Left))
            {
                state.Running = true;
                lock.unlock();
                Fill(m_state, stream);
                lock.lock();
            }
            while (!state.Used)
            {
                if (state.Failed) throw winrt::hresult_error(E_FAIL);
                if (!state.Left) return 0;
                if ((interrupt.callback && interrupt.callback(interrupt.opaque)) ||
                    std::chrono::steady_clock::now() >= deadline) throw winrt::hresult_canceled();
                state.Ready.wait_for(lock, std::chrono::milliseconds(50));
            }
            auto n = (std::min)(length, state.Used);
            auto first = (std::min)(n, state.Capacity - state.Head);
            std::memcpy(data, state.Ring.get() + state.Head, first);
            std::memcpy(data + first, state.Ring.get(), n - first);
            state.Head = (state.Head + n) % state.Capacity;
            state.Used -= n;
            return n;
        }
    };
}
