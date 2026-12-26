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
            uint64_t ReadUs{}, LongestReadUs{}, NextRefill{};
            uint32_t RefillTarget{};
            bool SlowLanding{};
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
            Stream ResumeStream{nullptr};
            bool Stopped{false};
            bool Reading{false}; // Includes the interval before ReadAsync gives us a cancellable operation.
            std::atomic_bool Failed{false};
            Windows::Foundation::IAsyncInfo Pending{nullptr};
        };

        std::shared_ptr<State> m_state;

        static void Restart(std::weak_ptr<State> pending)
        {
            auto state = pending.lock();
            if (!state) return;
            Stream stream{nullptr};
            {
                std::lock_guard lock(state->Mutex);
                stream = std::move(state->ResumeStream);
                if (!stream || state->Stopped || state->Running || state->Failed || !state->Left) return;
                state->Direct = false;
                state->Running = true;
            }
            Fill(state, std::move(stream));
        }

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
                        // A manually paused consumer may not release another
                        // block. Resume this producer without retaining a closed
                        // response, polling in the background or starting playback.
                        if (ReadAheadSignals::Suspended &&
                            ReadAheadSignals::WhenResumed([weak = std::weak_ptr{state}] { Restart(weak); }))
                        {
                            state->ResumeStream = std::move(stream);
                            target = 0;
                        }
                        state->Target = target;
                        count = state->Blocks.Reserve(static_cast<uint32_t>((std::min<int64_t>)(Chunk, state->Left)),
                            target, target, state->Left);
                        if (!count)
                        {
                            state->Running = false;
                            state->Direct = !state->Blocks.Used();
                            state->Ready.notify_one();
                            co_return;
                        }
                        state->Reading = true;
                    }
                    auto started = std::chrono::steady_clock::now();
                    auto read = stream.ReadAsync(buffer, count, Windows::Storage::Streams::InputStreamOptions::Partial);
                    {
                        std::unique_lock lock(state->Mutex);
                        if (state->Stopped)
                        {
                            lock.unlock();
                            read.Cancel();
                        }
                        else state->Pending = read.as<Windows::Foundation::IAsyncInfo>();
                    }
                    auto part = co_await read;
                    uint32_t delay{};
                    auto n = part.Length();
                    if (!n || n > count) throw winrt::hresult_error(E_FAIL);
                    {
                        std::lock_guard lock(state->Mutex);
                        state->Pending = nullptr;
                        state->Reading = false;
                        if (state->Stopped)
                        {
                            state->Ready.notify_one();
                            co_return;
                        }
                        state->Blocks.Commit(part.data(), n);
                        state->Left -= n;
                        state->Downloaded += n;
                        auto readUs = static_cast<uint64_t>(std::chrono::duration_cast<std::chrono::microseconds>(
                            std::chrono::steady_clock::now() - started).count());
                        state->ReadUs += readUs;
                        state->LongestReadUs = (std::max)(state->LongestReadUs, readUs);
                        if (state->RefillTarget && (!state->Left ||
                            state->Blocks.Used() >= state->RefillTarget))
                        {
                            state->Signals->Refill = false;
                            state->RefillTarget = 0;
                        }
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
                        delay = state->Flow.Delay(n, rate,
                            state->Signals->Presented && state->Left ? pace : 0,
                            started, std::chrono::steady_clock::now());
                        state->DelayedMs += delay;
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
                state->Reading = false;
                if (!state->Stopped) state->Signals->Refill = false;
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
#ifdef NOIRA_BUFFER_TEST
        bool HasPendingRead() const
        {
            std::lock_guard lock(m_state->Mutex);
            return m_state->Pending != nullptr;
        }
        bool AwaitingDirectRead() const
        {
            std::lock_guard lock(m_state->Mutex);
            return m_state->Direct;
        }
#endif
        uint32_t FailedTail() const noexcept
        {
            if (!m_state->Failed) return 0;
            std::lock_guard lock(m_state->Mutex);
            return !m_state->Stopped && m_state->Left > 0 ? m_state->Blocks.Used() : 0;
        }
        Metrics Snapshot() const
        {
            std::lock_guard lock(m_state->Mutex);
            return {m_state->Target, m_state->Blocks.Allocated(), m_state->Peak,
                m_state->Blocks.Used(), m_state->Downloaded, m_state->DelayedMs};
        }
        ~MediaReadAhead()
        {
            Stop();
            // A late completion owns its private Buffer, not a pointer into Blocks.
            // Return the budget now. Stop alone still preserves the frozen seek prefix.
            std::lock_guard lock(m_state->Mutex);
            m_state->Blocks.Clear();
        }

        // Only bytes committed under Mutex before Stop may cross the probe.
        // The cancelled read still owns its own buffer and cannot publish.
        uint32_t ConsumeStopped(uint8_t* data, uint32_t count)
        {
            std::lock_guard lock(m_state->Mutex);
            if (!m_state->Stopped) throw winrt::hresult_error(E_FAIL);
            return m_state->Blocks.Consume(data, count);
        }

        void Stop() noexcept
        {
            Windows::Foundation::IAsyncInfo pending{nullptr};
            {
                std::lock_guard lock(m_state->Mutex);
                if (m_state->Stopped) return;
                m_state->Stopped = true;
                m_state->ResumeStream = nullptr;
                m_state->Signals->Refill = false;
                pending = std::move(m_state->Pending);
            }
            // Cancel is asynchronous. Wait only for the in-flight read, outside
            // the producer lock, before closing the response and reusing the client.
            // A stuck Windows operation cannot hold up Stop or a superseding seek.
            if (pending) try { pending.Cancel(); } catch (...) {}
            std::unique_lock lock(m_state->Mutex);
            if (m_state->Reading)
                m_state->Ready.wait_for(lock, std::chrono::milliseconds(25), [&] { return !m_state->Reading; });
        }

        // Called only with the seek clock still frozen, immediately before
        // the landing frame. Never turn a failed producer into a buffering wait.
        void PrimeForSeek(AVIOInterruptCB interrupt, std::atomic<bool> const& cancelled, bool browsing)
        {
            using namespace std::chrono;
            auto& s = *m_state;
            std::unique_lock lock(s.Mutex);
            // A single late body read is jitter, not evidence of a slow link.
            auto target = ReadAheadPolicy::SeekReserve(s.Signals->BitRate.load(),
                s.Downloaded, s.ReadUs - s.LongestReadUs, s.Target, s.Blocks.Used(), browsing);
            s.SlowLanding = target != 0;
            if (!target) return;
            auto deadline = steady_clock::now() + milliseconds(browsing ? 1050 : 4100);
            auto lastProgress = steady_clock::now();
            auto lastBytes = s.Downloaded;
            while (s.Blocks.Used() < target && s.Target >= target && s.Running &&
                !s.Stopped && !s.Failed && s.Left && !s.Signals->Paused && !cancelled &&
                steady_clock::now() < deadline)
            {
                if (interrupt.callback && interrupt.callback(interrupt.opaque)) break;
                // Let the existing read timeout / retry logic own a real outage.
                if (s.Downloaded != lastBytes)
                {
                    lastBytes = s.Downloaded;
                    lastProgress = steady_clock::now();
                }
                if (steady_clock::now() - lastProgress >= milliseconds(250)) break;
                s.Ready.wait_for(lock, milliseconds(20));
            }
        }

        void FillReleasedSpace(Stream const& stream)
        {
            auto& s = *m_state;
            {
                std::lock_guard lock(s.Mutex);
                if (s.Stopped || s.Failed || s.Running || !s.Left || ReadAheadSignals::Suspended) return;
                // The old queue may still own the entire budget. Try again
                // only when another block can be reserved for the new body.
                if (s.Direct && !s.Target) return;
                if (s.Target && ReadAheadBlocks::Total() >= s.Target) return;
                s.Direct = false;
                s.Running = true;
            }
            Fill(m_state, stream);
        }

        void Start(Stream const& stream)
        {
            // Only on a new response, before handing it to the consumer.
            m_state->Running = true;
            Fill(m_state, stream);
        }

        uint32_t Read(Stream const& stream, uint8_t* data, uint32_t length,
            AVIOInterruptCB interrupt, std::chrono::seconds timeout)
        {
            auto& state = *m_state;
            auto deadline = std::chrono::steady_clock::now() + timeout;
            std::unique_lock lock(state.Mutex);
            while (!state.Blocks.Used())
            {
                if (state.Direct)
                {
                    // A consumer can claim an empty response during suspension.
                    // Revoke the pending restart before releasing the same lock.
                    state.ResumeStream = nullptr;
                    return DirectRead;
                }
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
            // Request one bounded hold per drained window. Exclude the longest
            // individual read so a single pause never arms sustained recovery.
            // Only the current seek response can opt in. Never introduce a
            // clock hold during ordinary startup, a retry, or a fast seek.
            if (state.RefillTarget && !state.Signals->Refill) state.RefillTarget = 0;
            if (state.SlowLanding && state.Target >= 8 * ReadAheadBlocks::MiB &&
                state.Blocks.Used() < ReadAheadBlocks::MiB / 2 &&
                state.Downloaded >= (std::max<uint64_t>)(state.NextRefill, 8 * ReadAheadBlocks::MiB) &&
                !state.Failed && state.Left > 4 * ReadAheadBlocks::MiB &&
                state.Signals->Presented && !state.Signals->Paused && !state.RefillTarget)
            {
                auto rate = state.Signals->BitRate.load();
                auto supplyUs = state.ReadUs - state.LongestReadUs;
                auto supply = supplyUs ? static_cast<double>(state.Downloaded) * 8000000.0 / supplyUs : 0;
                if (supplyUs > 1000000 && rate >= 1000000 && supply < 0.94 * rate)
                {
                    state.RefillTarget = static_cast<uint32_t>((std::min<uint64_t>)(
                        state.Target / 2, static_cast<uint64_t>(supply / 30)));
                    if (state.RefillTarget > state.Blocks.Used())
                    {
                        state.NextRefill = state.Downloaded + state.RefillTarget;
                        state.Signals->Refill = true;
                    }
                }
            }
            if (!state.Running && !state.Failed && state.Left && !ReadAheadSignals::Suspended &&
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
