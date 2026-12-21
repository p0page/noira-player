#pragma once

#include <winrt/Windows.Storage.Streams.h>
#include <algorithm>
#include <chrono>
#include <cstring>
#include <condition_variable>
#include <memory>
#include "ReadAheadBlocks.h"
#include "ReadAheadMemory.h"
#ifdef NOIRA_HEADLESS_MEDIA_TEST
#include <cstdio>
#endif
#if defined(_DEBUG)
#include "../NativePlaybackDiagnostics.h"
#endif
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

        struct State
        {
            State(int64_t remaining, std::shared_ptr<ReadAheadSignals> signals,
                std::shared_ptr<ReadAheadMemory> memory) : Signals(std::move(signals)),
                Memory(std::move(memory)), Left(remaining)
            {
#ifdef NOIRA_HEADLESS_MEDIA_TEST
                wchar_t name[24]{};
                auto count = GetEnvironmentVariableW(L"NOIRA_BUFFER_TRIAL", name, 24);
                if (count && count < 24)
                {
                    Trace = true;
                    Fixed = std::wstring_view(name) == L"fixed";
                    Unpaced = Fixed || std::wstring_view(name) == L"capacity";
                }
#endif
            }
#ifdef NOIRA_HEADLESS_MEDIA_TEST
            bool Trace{}, Fixed{}, Unpaced{};
            std::chrono::steady_clock::time_point TraceAt{};
#endif
            std::shared_ptr<ReadAheadSignals> Signals;
            std::shared_ptr<ReadAheadMemory> Memory;
            ReadAheadPolicy Flow;
            uint32_t Target{};
            uint32_t Peak{};
            uint64_t Downloaded{};
            uint64_t DelayedMs{};
#if defined(_DEBUG)
            std::chrono::steady_clock::time_point NextSample{};
#endif
            std::mutex Mutex;
            std::condition_variable Ready;
            int64_t Left;
            ReadAheadBlocks Blocks;
            bool Direct{};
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
                    uint32_t count, owned;
                    {
                        std::lock_guard lock(state->Mutex);
                        if (state->Stopped) co_return;
                        owned = state->Blocks.Allocated();
                    }
                    auto target = state->Memory->Sample(owned, *state->Signals);
#ifdef NOIRA_HEADLESS_MEDIA_TEST
                    if (state->Fixed) target = (std::min)(target, 32*ReadAheadBlocks::MiB);
#endif
                    {
                        std::lock_guard lock(state->Mutex);
                        if (state->Stopped || !state->Left)
                        {
                            state->Running = false;
                            co_return;
                        }
                        state->Target = target;
                        if (state->Signals->Paused) target = 0;
                        count = state->Blocks.Reserve(static_cast<uint32_t>((std::min<int64_t>)(Chunk, state->Left)),
                            target, target, state->Left);
                        if (!count)
                        {
                            state->Running = false;
                            state->Direct = !state->Blocks.Used();
                            state->Ready.notify_one();
                            co_return;
                        }
                    }
                    auto started = std::chrono::steady_clock::now();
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
                    uint32_t delay{};
                    auto n = part.Length();
                    if (!n || n > count) throw winrt::hresult_error(E_FAIL);
                    {
                        std::lock_guard lock(state->Mutex);
                        state->Pending = nullptr;
                        if (state->Stopped) co_return;
                        state->Blocks.Commit(part.data(), n);
                        state->Left -= n;
                        state->Downloaded += n;
                        state->Peak = (std::max)(state->Peak, state->Blocks.Allocated());
                        auto pace = state->Flow.Pace(state->Blocks.Used(), target);
#ifdef NOIRA_HEADLESS_MEDIA_TEST
                        if (state->Unpaced) pace = 0;
                        if (state->Trace && started >= state->TraceAt)
                        {
                            state->TraceAt = started + std::chrono::milliseconds(250);
                            std::fprintf(stderr, "buffer %u %u %u %llu %llu\n", target, state->Blocks.Used(),
                                state->Peak, state->Signals->BitRate.load(), state->DelayedMs);
                        }
#endif
                        auto rate = state->Signals->BitRate.load();
                        if (pace && rate && state->Signals->Presented && state->Left)
                        {
                            auto elapsed = std::chrono::duration_cast<std::chrono::milliseconds>(
                                std::chrono::steady_clock::now() - started).count();
                            auto interval = (std::min<uint64_t>)(50, uint64_t(n) * 80000 / rate / pace);
                            if (elapsed >= 0 && interval > uint64_t(elapsed))
                                delay = static_cast<uint32_t>(interval - elapsed);
                            state->DelayedMs += delay;
                        }
                    }
                    state->Ready.notify_one();
#if defined(_DEBUG)
                    if (started >= state->NextSample)
                    {
                        state->NextSample = started + std::chrono::seconds(1);
                        uint32_t available, allocated;
                        {
                            std::lock_guard lock(state->Mutex);
                            available = state->Blocks.Used();
                            allocated = state->Blocks.Allocated();
                        }
                        wchar_t line[320]{};
                        swprintf_s(line, L"ReadAhead target=%u allocated=%u peak=%u available=%u downloaded=%llu delayMs=%llu bitrate=%llu",
                            target, allocated, state->Peak, available, state->Downloaded, state->DelayedMs,
                            state->Signals->BitRate.load());
                        AppendNativePlaybackDiagnostic(line);
                    }
#endif
                    if (delay) co_await winrt::resume_after(std::chrono::milliseconds(delay));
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
        static constexpr uint32_t DirectRead = UINT32_MAX;
        MediaReadAhead(int64_t length, std::shared_ptr<ReadAheadSignals> signals,
            std::shared_ptr<ReadAheadMemory> memory)
            : m_state(std::make_shared<State>(length, std::move(signals), std::move(memory))) {}

        struct Metrics
        {
            uint32_t Target, Allocated, Peak, Available;
            uint64_t Downloaded, DelayedMs;
        };
        Metrics Snapshot() const
        {
            std::lock_guard lock(m_state->Mutex);
            return {m_state->Target, m_state->Blocks.Allocated(), m_state->Peak,
                m_state->Blocks.Used(), m_state->Downloaded, m_state->DelayedMs};
        }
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
            while (!state.Blocks.Used())
            {
                if (state.Direct) return DirectRead;
                if (!state.Running && !state.Failed && state.Left)
                {
                    state.Running = true;
                    lock.unlock();
                    Fill(m_state, stream);
                    lock.lock();
                    continue;
                }
                if (state.Failed) throw winrt::hresult_error(E_FAIL);
                if (!state.Left) return 0;
                if ((interrupt.callback && interrupt.callback(interrupt.opaque)) ||
                    std::chrono::steady_clock::now() >= deadline) throw winrt::hresult_canceled();
                state.Ready.wait_for(lock, std::chrono::milliseconds(50));
            }
            auto before = state.Blocks.Allocated();
            auto n = state.Blocks.Consume(data, length);
            if (!state.Running && !state.Failed && state.Left && !state.Signals->Paused &&
                (before != state.Blocks.Allocated() || !state.Blocks.Used()))
            {
                state.Running = true;
                lock.unlock();
                Fill(m_state, stream);
            }
            return n;
        }
    };
}
