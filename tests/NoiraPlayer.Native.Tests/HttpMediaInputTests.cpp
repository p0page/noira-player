#include "pch.h"
#include "Media/HttpMediaInput.h"

#include <array>
#include <cassert>
#include <cstdint>
#include <filesystem>
#include <fstream>
#include <iostream>
#include <string>
#include <thread>
#include <vector>

extern "C"
{
#include <libavformat/avformat.h>
}

using winrt::NoiraPlayer::Native::implementation::HttpMediaInput;

#include "Media/SecureMediaStream.h"

int main(int argc, char** argv)
{
    winrt::init_apartment();
    using winrt::NoiraPlayer::Native::implementation::ReadAheadBlocks;
    constexpr auto mb = ReadAheadBlocks::MiB;
    {
        ReadAheadBlocks first, second;
        std::vector<uint8_t> input(mb + 7, 81), output(mb + 7);
        assert(first.Reserve(mb, 2*mb, 2*mb, mb+7) == mb);
        first.Commit(input.data(), mb);
        assert(first.Reserve(7, 2*mb, 2*mb, 7) == 7);
        assert(second.Reserve(1, mb, 2*mb, mb) == 0);
        assert(first.Consume(output.data(), mb) == mb);
        assert(first.Allocated() == 7);
        first.Commit(input.data()+mb, 7);
        assert(first.Reserve(1, 0, 0, 1) == 0);
        assert(first.Consume(output.data()+mb, 7) == 7);
        assert(output == input && first.Allocated() == 0);
        assert(second.Reserve(8, mb, mb, mb) == 8);
        second.Commit(input.data(), 5);
        assert(second.Reserve(9, mb, mb, mb) == 9);
        assert(second.Consume(output.data(), 5) == 5 && second.Allocated() == mb);
        second.Commit(input.data(), 9);
        assert(second.Consume(output.data(), 9) == 9);
    }
    assert(ReadAheadBlocks::Total() == 0);
    using namespace winrt::NoiraPlayer::Native::implementation;
    {
        // Never make healthy, short, or already buffered reads wait.
        assert(ReadAheadPolicy::SeekReserve(60000000, 6000000, 1000000, 32*mb, 0) > 20*mb);
        assert(!ReadAheadPolicy::SeekReserve(60000000, 8000000, 1000000, 32*mb, 0));
        assert(!ReadAheadPolicy::SeekReserve(0, 6000000, 1000000, 32*mb, 0));
        assert(!ReadAheadPolicy::SeekReserve(60000000, 65536, 1000000, 32*mb, 0));
        assert(!ReadAheadPolicy::SeekReserve(60000000, 6000000, 1000000, 32*mb, 9*mb));
        assert(!ReadAheadPolicy::SeekReserve(60000000, 6000000, 1000000, 0, 0));
        assert(ReadAheadPolicy::SeekReserve(60000000, 6000000, 1000000, 8*mb, 0) == 6*mb);
        assert(ReadAheadPolicy::SeekReserve(60000000, 6000000, 1000000, 32*mb, 0, true) == 6000000);
        assert(!ReadAheadPolicy::SeekReserve(60000000, 6000000, 1000000, 4*mb, 0, true));
        assert(!ReadAheadPolicy::SeekReserve(60000000, 7125000, 1000000, 32*mb, 0));
    }
    {
        SeekHistory h, other;
        std::vector<uint8_t> original(2*mb), copy(2*mb);
        for (size_t i = 0; i < original.size(); ++i) original[i] = static_cast<uint8_t>(i % 251);
        constexpr int64_t size = 256*mb;
        assert(!h.Select(5, size, false) && !SeekHistory::Total());
        assert(!h.Select(size-10, size, true) && !SeekHistory::Total());
        assert(!h.Select(5, size, true));
        h.Record(6, original.data(), mb); // no holes
        h.Record(5, original.data(), mb);
        h.Record(5+mb, original.data()+mb, mb);
        assert(h.Select(5, size, true) == 2*mb);
        assert(h.Copy(5, copy.data(), mb+7) == mb+7);
        assert(h.Copy(5+mb+7, copy.data()+mb+7, mb) == mb-7);
        assert(copy == original && !h.Copy(4, copy.data(), 1));
        for (int i=1; i<6; ++i) assert(!h.Select(i*20*mb, size, true));
        assert(SeekHistory::Total() == SeekHistory::Capacity);
        assert(!other.Select(100, size, true));
        other.Record(100, original.data(), mb);
        assert(!other.Copy(100, copy.data(), mb));
        assert(h.Select(5, size, true) == 2*mb);
        assert(!h.Select(150*mb, size, true));
        assert(h.Select(5, size, true) == 2*mb); // recently touched, retained
        assert(!h.Select(5, size, false) && !SeekHistory::Total());
    }
    {
        constexpr auto xsx = ReadAheadPolicy::XboxCapMiB(L"XBOX_SCARLETT_AN", L"Xbox Series X");
        static_assert(xsx == 256);
        static_assert(ReadAheadPolicy::XboxCapMiB(L"XBOX_SCARLETT_AN", L"Xbox Series S") == 32);
        static_assert(ReadAheadPolicy::XboxCapMiB(L"unknown", L"Xbox Series X") == 32);
        static_assert(ReadAheadPolicy::XboxCapMiB(L"", L"") == 32);
#if !defined(_DEBUG) && !defined(NOIRA_XBOX_BUFFER_TRIAL)
        static_assert(ReadAheadPolicy::XboxCapMiB(L"", L"Xbox Series X") == 32);
        static_assert(ReadAheadPolicy::XboxCapMiB(L"Xbox Series S", L"Xbox Series S") == 32);
#endif
        ReadAheadBudget console{3328ull*mb,1000ull*mb,0,xsx};
        constexpr auto boundary = 64ull * mb * 8 / 20;
        assert(ReadAheadPolicy::Target(console, boundary, 0) == 64*mb);
        assert(ReadAheadPolicy::Target(console, boundary + 1, 0) == 256*mb);
        assert(ReadAheadPolicy::Target(console, 40586248, 0) == 256*mb);
        assert(ReadAheadPolicy::Target(console, 51970404, 0) == 256*mb);
        assert(ReadAheadPolicy::Target(console, 120000000, 256*mb) == 256*mb);
        assert(ReadAheadPolicy::Target(console, 20000000, 0) == 64*mb);
        assert(ReadAheadPolicy::Target(console, 0, 0) == 32*mb);
        console.Used = 2500ull*mb;
        assert(ReadAheadPolicy::Target(console, 52000000, 0) == 128*mb);
        console.High = true;
        assert(ReadAheadPolicy::Target(console, 52000000, 256*mb) == 32*mb);
        console.Over = true;
        assert(!ReadAheadPolicy::Target(console, 52000000, 256*mb));

        ReadAheadPolicy policy;
        auto now = ReadAheadPolicy::Clock::now();
        assert(policy.Update(256*mb,false,now) == 32*mb);
        assert(policy.Update(256*mb,true,now) == 256*mb);
        assert(policy.Update(32*mb,true,now) == 32*mb);
        assert(policy.Update(256*mb,true,now) == 32*mb);
        for (auto tier : {64u,128u,256u})
        {
            now += std::chrono::seconds(10);
            assert(policy.Update(256*mb,true,now) == tier*mb);
        }
    }
    {
        ReadAheadBudget budget{1024ull*mb,640ull*mb,0,128};
        auto target = [&](uint64_t rate = 80000000) { return ReadAheadPolicy::Target(budget,rate,32*mb); };
        assert(target() == 128*mb && target(10000000) == 32*mb && target(0) == 32*mb);
        assert(target(20000000) == 64*mb);
        budget.High = true;
        assert(target() == 32*mb);
        budget.High = false;
        budget.Over = true;
        assert(!target());
        budget.Over = false;
        budget.Used = 800ull*mb;
        assert(target() == 64*mb);
        budget.Used = 880ull*mb;
        assert(target() == 16*mb);
        budget.Used = 912ull*mb;
        assert(!target());
        budget.Limit = 0;
        assert(target() == 32*mb);
        budget.Limit = UINT64_MAX;
        assert(target() == 32*mb);
        ReadAheadPolicy policy;
        auto now = ReadAheadPolicy::Clock::now();
        assert(policy.Update(128*mb,false,now) == 32*mb);
        assert(policy.Update(128*mb,true,now) == 128*mb);
        assert(policy.Update(16*mb,true,now) == 16*mb);
        assert(policy.Update(128*mb,true,now) == 16*mb);
        assert(policy.Update(128*mb,true,now+std::chrono::seconds(9)) == 16*mb);
        assert(policy.Update(128*mb,true,now+std::chrono::seconds(10)) == 32*mb);
        assert(policy.Pace(49,100) == 0 && policy.Pace(50,100) == 30);
        assert(policy.Pace(80,100) == 15 && policy.Pace(66,100) == 15);
        assert(policy.Pace(64,100) == 30 && policy.Pace(24,100) == 0);
    }
    {
        // 8 KiB at 1.5x 80 Mbit/s is only 0.546 ms. Per-read truncation
        // would remove throttling completely. Real I/O time must count too.
        ReadAheadPolicy policy;
        auto now = ReadAheadPolicy::Clock::now();
        uint32_t total = 0;
        for (int i = 0; i < 100; ++i)
        {
            auto delay = policy.Delay(8192, 80000000, 15, now, now);
            total += delay;
            now += std::chrono::milliseconds(delay);
        }
        assert(total >= 50 && total <= 55);
        assert(policy.Delay(8192, 80000000, 0, now, now) == 0);
        assert(policy.Delay(65536, 80000000, 15, now, now+std::chrono::seconds(1)) == 0);
        assert(policy.Delay(65536, 1000, 30, now, now) == 50);
    }
    // Deterministic 120 s virtual-clock trials. This tests the actual policy,
    // not the decoder. No inference about real memory or display hardware.
    for (unsigned rate : {40u,80u,120u})
    for (unsigned mode : {0u,1u,2u})
    for (unsigned run = 0; run < 5; ++run)
    {
        ReadAheadPolicy policy;
        auto target = ReadAheadPolicy::Target({1024ull*mb,500ull*mb,0,mode ? 128u : 32u},
            rate * 1000000ull, 0);
        uint32_t available = 0;
        auto step = rate * 1250u; // bytes per 10 ms
        int observed = 0;
        bool shouldCover = false;
        for (unsigned t = 0; t < 12000; ++t)
        {
            unsigned stall = 0;
            for (auto [start,length] : { std::pair{1600u,300u}, {4300u,800u}, {7800u,1500u} })
            {
                if (t == start)
                {
                    ++observed;
                    shouldCover = available >= step * (length + 200u);
                }
                if (t >= start && t < start + length) stall = length;
            }
            unsigned speed = (t >= 9500 && t < 10300) ? 70u : (t >= 10300 && t < 10800) ? 105u : 200u;
            if (t < 30u*run || stall) speed = 0;
            auto pace = mode == 2 ? policy.Pace(available, target) : 0;
            if (pace) speed = (std::min)(speed,pace * 10u);
            auto read = (std::min)(target - available, step * speed / 100u);
            available += read;
            if (stall && shouldCover) assert(available >= step);
            available -= (std::min)(step,available);
            assert(available <= target);
        }
        assert(observed == 3 && available > 0);
    }
    if (argc == 3)
    {
        using winrt::NoiraPlayer::Native::implementation::SecureMediaStream;
        AVIOInterruptCB interrupt{};
        const std::string scenario(argv[1]);
#ifdef NOIRA_BUFFER_TEST
        if (scenario.starts_with("continuation"))
        {
            using namespace std::chrono;
            auto signals = std::make_shared<ReadAheadSignals>();
            signals->Presented = true;
            SecureMediaStream stream(argv[2], interrupt, signals);
            stream.SimulateBudget({1024ull*mb,500ull*mb,0,8});
            std::array<uint8_t,65536> out{};
            auto check = [&] {
                auto pos = stream.Position();
                auto n = stream.Read(out.data(), static_cast<int>(out.size()));
                assert(n > 0 && stream.Position() == pos + n);
                for (int i=0; i<n; ++i) assert(out[i] == (pos+i)%251);
                assert(ReadAheadBlocks::Total() <= 8*mb);
            };
            check();
            auto until = steady_clock::now() + seconds(5);
            while (stream.MissingOffset() < 0 && steady_clock::now() < until)
                std::this_thread::sleep_for(milliseconds(5));
            auto missing = stream.MissingOffset();
            assert(missing > stream.Position());
            stream.PrepareRetry(missing);
            const bool reject = scenario == "continuation-changed" || scenario == "continuation-offset";
            until = steady_clock::now() + (reject ? milliseconds(300) : milliseconds(5000));
            while (!stream.StagedBytes() && steady_clock::now() < until)
            {
                stream.PumpPrepared();
                std::this_thread::sleep_for(milliseconds(5));
            }
            assert((stream.StagedBytes() > 0) == !reject);
            if (scenario == "continuation-seek")
            {
                assert(stream.Seek(8*mb, SEEK_SET) == 8*mb);
                assert(!stream.StagedBytes());
                check();
                return 0;
            }
            while (stream.Position() < missing) check();
            assert(stream.Position() == missing && stream.Read(out.data(), 1) == AVERROR(EIO));
            try { stream.Open(missing); }
            catch (winrt::hresult_error const&) { assert(reject); return 0; }
            assert(!reject && stream.Position() == missing);
            while (stream.Position() < missing + 10*mb) check();
            return 0;
        }
        if (scenario.starts_with("history"))
        {
            auto signals = std::make_shared<ReadAheadSignals>();
            signals->Presented = true;
            SecureMediaStream stream(argv[2], interrupt, signals);
            stream.SimulateBudget({1024ull*mb,500ull*mb,0,32});
            auto check = [&](int bytes) {
                std::array<uint8_t,65536> out{};
                while (bytes > 0)
                {
                    auto pos = stream.Position();
                    auto n = stream.Read(out.data(), (std::min)(bytes, static_cast<int>(out.size())));
                    assert(n > 0 && n <= bytes);
                    for (int i=0; i<n; ++i) assert(out[i] == (pos+i)%251);
                    bytes -= n;
                }
            };
            auto seek = [&](int64_t offset) { return stream.Seek(offset, SEEK_SET, true); };
            assert(seek(100) == 100);
            check(2*mb);
            assert(seek(24*mb) == 24*mb);
            check(65536);
            if (scenario=="history-pressure")
                stream.SimulateBudget({1024ull*mb,950ull*mb,0,32,true});
            auto result = seek(100);
            if (scenario=="history-changed" || scenario=="history-offset")
            {
                assert(result < 0);
                uint8_t byte{};
                assert(stream.Read(&byte, 1) < 0);
            }
            else
            {
                assert(result == 100);
                if (scenario=="history-pressure") assert(!SeekHistory::Total());
                check(2*mb+4096); // verify both sides of the join
            }
            return 0;
        }
        if (scenario == "capacity" || scenario == "xsx-capacity")
        {
            auto verifyCapacity = [&](ReadAheadBudget budget, uint64_t rate, uint32_t minimum, bool closeSuspended = false)
            {
                const auto cap = budget.DeviceMiB;
                auto signals = std::make_shared<ReadAheadSignals>();
                signals->BitRate = rate;
                signals->Presented = true;
                SecureMediaStream stream(argv[2], interrupt, signals);
                stream.SimulateBudget(budget);
                std::array<uint8_t,65536> buffer{};
                auto check = [&] {
                    auto pos = stream.Position();
                    auto count = stream.Read(buffer.data(), static_cast<int>(buffer.size()));
                    assert(count > 0);
                    for (int i = 0; i < count; ++i) assert(buffer[i] == (pos+i)%251);
                };
                // A suspended app must not begin prefetch, even for a manually
                // paused stream. Demand reads still work and retain byte order.
                ReadAheadSignals::Suspended = true;
                signals->Paused = true;
                check();
                auto const suspended = stream.BufferSnapshot();
                assert(suspended.Available == 0 && suspended.Allocated == 0 && suspended.Target == 0);
                ReadAheadSignals::Resume();
                signals->Paused = false;
                check();
                signals->Paused = true;
                if (scenario == "xsx-capacity" && cap == 128)
                {
                    // Suspend a running producer while the user is paused. Only
                    // the one pending 64 KiB read may finish after suspension.
                    const auto until = std::chrono::steady_clock::now() + std::chrono::seconds(4);
                    while (stream.BufferSnapshot().Available < 4*mb && std::chrono::steady_clock::now() < until)
                        std::this_thread::sleep_for(std::chrono::milliseconds(1));
                    ReadAheadSignals::Suspended = true;
                    const auto before = stream.BufferSnapshot();
                    const auto position = stream.Position();
                    assert(before.Available >= 4*mb && before.Available < minimum/2);
                    while (stream.BufferSnapshot().Target && std::chrono::steady_clock::now() < until)
                        std::this_thread::sleep_for(std::chrono::milliseconds(5));
                    std::this_thread::sleep_for(std::chrono::milliseconds(100));
                    const auto frozen = stream.BufferSnapshot();
                    assert(!frozen.Target);
                    assert(frozen.Available >= before.Available && frozen.Available - before.Available <= buffer.size());
                    assert(frozen.Downloaded - before.Downloaded == frozen.Available - before.Available);
                    assert(stream.Position() == position);
                    if (closeSuspended) return;
                    ReadAheadSignals::Resume();
                    // No consumption or play/pause toggle after system resume:
                    // the existing producer must refill from this exact byte.
                    assert(signals->Paused && stream.Position() == position);
                    std::cout << "suspend during prefetch " << before.Available << " -> " << frozen.Available << std::endl;
                }
                const auto pausedAt = stream.Position();
                const auto availableAtPause = stream.BufferSnapshot().Available;
                assert(availableAtPause < minimum);
                auto until = std::chrono::steady_clock::now() + std::chrono::seconds(8);
                while (stream.BufferSnapshot().Available < minimum &&
                    std::chrono::steady_clock::now() < until)
                    std::this_thread::sleep_for(std::chrono::milliseconds(10));
                auto sample = stream.BufferSnapshot();
                assert(sample.Target == cap*mb && sample.Peak <= sample.Target);
                assert(sample.Available >= minimum && sample.Available > availableAtPause);
                assert(sample.Available <= sample.Allocated);
                if (stream.Size() - pausedAt > cap*mb) assert(sample.Allocated == cap*mb);
                std::cout << "capacity " << cap << " bytes " << sample.Available << std::endl;
                assert(stream.Position() == pausedAt);
                signals->Paused = false;
                while (stream.Position() < stream.Size()) check();
                assert(stream.Read(buffer.data(), 1) == AVERROR_EOF);
            };
            if (scenario == "xsx-capacity")
            {
                // A seek may launch a fresh response while AVIO is consuming
                // historical bytes. Suspend before the producer's first sample.
                for (bool demand : { false, true })
                {
                    using namespace winrt::Windows::Storage::Streams;
                    InMemoryRandomAccessStream body;
                    DataWriter writer(body.GetOutputStreamAt(0));
                    writer.WriteByte(42);
                    assert(writer.StoreAsync().get() == 1);
                    auto input = body.GetInputStreamAt(0);
                    auto signals = std::make_shared<ReadAheadSignals>();
                    signals->Paused = true;
                    auto memory = std::make_shared<ReadAheadMemory>();
                    memory->SetTestBudget({1024ull*mb,500ull*mb,0,32});
                    MediaReadAhead ahead(1, signals, memory);
                    ReadAheadSignals::Suspended = true;
                    ahead.Start(input);
                    const auto limit = std::chrono::steady_clock::now() + std::chrono::seconds(3);
                    while (!ahead.AwaitingDirectRead() && std::chrono::steady_clock::now() < limit)
                        std::this_thread::sleep_for(std::chrono::milliseconds(1));
                    assert(ahead.AwaitingDirectRead() && !ahead.Snapshot().Downloaded);
                    uint8_t value{};
                    if (demand)
                        assert(ahead.Read(input, &value, 1, interrupt, std::chrono::seconds(1)) == MediaReadAhead::DirectRead);
                    ReadAheadSignals::Resume();
                    if (demand)
                    {
                        // Direct I/O has already claimed this stream.
                        assert(ahead.AwaitingDirectRead() && !ahead.Snapshot().Downloaded);
                    }
                    else
                    {
                        while (!ahead.Snapshot().Available && std::chrono::steady_clock::now() < limit)
                            std::this_thread::sleep_for(std::chrono::milliseconds(1));
                        assert(ahead.Snapshot().Available == 1 && ahead.Snapshot().Downloaded == 1);
                        assert(ahead.Read(input, &value, 1, interrupt, std::chrono::seconds(1)) == 1 && value == 42);
                    }
                }
                std::cout << "empty producer resumed or claimed by direct reader" << std::endl;
                constexpr auto cap = ReadAheadPolicy::XboxCapMiB(L"XBOX_SCARLETT_AN", L"Xbox Series X");
                // Use a high synthetic rate so water-level pacing fits the test deadline.
                // The shorter /ahead fixture runs out of data before reaching 128 MiB.
                // Closing a suspended response must release its whole budget
                // before the system resumes. A stale callback cannot reopen it.
                verifyCapacity({1024ull*mb,500ull*mb,0,128}, 400000000, 127*mb, true);
                assert(ReadAheadSignals::Suspended && !ReadAheadBlocks::Total());
                ReadAheadSignals::Resume();
                assert(!ReadAheadBlocks::Total());
                std::cout << "suspended response released" << std::endl;
                verifyCapacity({1024ull*mb,500ull*mb,0,128}, 400000000, 127*mb);
                verifyCapacity({3328ull*mb,1100ull*mb,0,cap}, 400000000, 255*mb);
            }
            else
            {
                for (int round = 0; round < 5; ++round)
                for (int trial = 0; trial < 2; ++trial)
                {
                    const auto cap = (trial + round) % 2 ? 128u : 32u;
                    verifyCapacity({1024ull*mb,500ull*mb,0,cap}, 80000000, (cap == 32 ? 31 : 63)*mb);
                }
            }
            return 0;
        }
        if (scenario == "seek-index" || scenario == "seek-index-stall")
        {
            // A deep resume jumps to the index near EOF and immediately back
            // to a keyframe. The old read may not yet have published Pending.
            std::array<uint8_t, 32768> sample{};
            for (int i = 0; i < 48; ++i)
            {
                assert(ReadAheadBlocks::Total() == 0);
                SecureMediaStream stream(argv[2], interrupt);
                stream.SimulateBudget({1024ull*mb,500ull*mb,0,32});
                auto readAt = [&](int64_t position, int count)
                {
                    assert(stream.Position() == position);
                    auto n = stream.Read(sample.data(), count);
                    assert(n > 0 && n <= count);
                    for (int j = 0; j < n; ++j) assert(sample[j] == (position + j) % 251);
                };
                readAt(0, 32768);
                if (scenario == "seek-index-stall" && i % 8 == 0)
                {
                    // The server withholds all data after 64 KiB. Prove that a
                    // producer really is waiting there before cancelling it.
                    auto deadline = std::chrono::steady_clock::now() + std::chrono::seconds(2);
                    while ((stream.BufferSnapshot().Downloaded != 65536 || !stream.HasPendingRead()) &&
                        std::chrono::steady_clock::now() < deadline)
                        std::this_thread::sleep_for(std::chrono::milliseconds(1));
                    assert(stream.BufferSnapshot().Downloaded == 65536 && stream.HasPendingRead());
                }
                else if (i % 3) std::this_thread::sleep_for(std::chrono::milliseconds(i % 7));
                auto index = stream.Size() - 15680;
                auto keyframe = stream.Size() - 5500000;
                assert(stream.Seek(index, SEEK_SET, true) == index);
                readAt(index, 15680);
                assert(stream.Seek(keyframe, SEEK_SET, true) == keyframe);
                readAt(keyframe, 32768);
            }
            assert(ReadAheadBlocks::Total() == 0);
            std::cout << scenario << " passed" << std::endl;
            return 0;
        }
#endif
        if (scenario == "seek-stress")
        {
            SecureMediaStream stream(argv[2], interrupt);
            std::array<uint8_t, 8192> sample{};
            for (int i = 0; i < 100; ++i)
            {
                auto position = (int64_t(i+1) * 7919 * 997) % (stream.Size() - 65536);
                assert(stream.Seek(position, SEEK_SET) == position);
                auto n = stream.Read(sample.data(), static_cast<int>(sample.size()));
                assert(n > 0);
                for (int j = 0; j < n; ++j) assert(sample[j] == (position+j)%251);
            }
            std::cout << "seek-stress passed" << std::endl;
            return 0;
        }
        if (scenario == "ahead")
        {
            SecureMediaStream stream(argv[2], interrupt);
            std::array<uint8_t, 32123> buffer{};
            auto verify = [&] {
                auto position = stream.Position();
                auto n = stream.Read(buffer.data(), static_cast<int>(buffer.size()));
                assert(n > 0 && n <= buffer.size() && stream.Position() == position + n);
                for (int i = 0; i < n; ++i) assert(buffer[i] == (position+i)%251);
            };
            // Start a new range while the old producer can still be active.
            verify();
            assert(stream.Seek(70137, SEEK_SET) == 70137);
            verify();
            std::this_thread::sleep_for(std::chrono::milliseconds(150));
            while (stream.Position() < stream.Size()) verify();
            assert(stream.Read(buffer.data(), 1) == AVERROR_EOF);
            assert(stream.Seek(-7, SEEK_END) == stream.Size()-7);
            while (stream.Position() < stream.Size()) verify();
            std::cout << "ahead passed" << std::endl;
            return 0;
        }
        if (scenario.starts_with("stall"))
        {
            using namespace std::chrono;
            auto start = steady_clock::now();
            if (scenario == "stall-cancel")
            {
                interrupt.opaque = &start;
                interrupt.callback = [](void* ctx) -> int {
                    return steady_clock::now() - *static_cast<steady_clock::time_point*>(ctx) >= milliseconds(400);
                };
            }
            SecureMediaStream stream(argv[2], interrupt);
            std::array<uint8_t, 8192> bytes{};
            while (stream.Position() < stream.Size())
            {
                auto offset = stream.Position();
                int n = stream.Read(bytes.data(), static_cast<int>(bytes.size()));
                if (n <= 0)
                {
                    assert(stream.Position() == 65536);
                    if (scenario == "stall-cancel") assert(steady_clock::now() - start < seconds(2));
                    else if (scenario == "stall-permanent") assert(steady_clock::now() - start < seconds(10));
                    else assert(scenario == "stall-changed" && n == AVERROR(EIO));
                    break;
                }
                for (int i = 0; i < n; ++i) assert(bytes[i] == (offset + i) % 251);
            }
            assert((scenario == "stall" || scenario == "stall-slow") == (stream.Position() == stream.Size()));
            std::cout << scenario << " passed " << duration_cast<milliseconds>(steady_clock::now()-start).count() << "ms\n";
            return 0;
        }
        if (scenario == "weak" || scenario == "bad-length")
        {
            try { SecureMediaStream stream(argv[2], interrupt); }
            catch (winrt::hresult_error const& e)
            {
                if (e.code() != E_FAIL) return 9;
                std::cout << scenario << " passed" << std::endl;
                return 0;
            }
            return 10;
        }
        if (scenario == "segments" || scenario == "cut" || scenario == "changed")
        {
            try
            {
                SecureMediaStream stream(argv[2], interrupt);
                std::array<uint8_t, 8192> bytes{};
                if (stream.Size() != 262144 || !stream.Seekable()) return 3;
                bool reopened = false;
                while (stream.Position() < stream.Size())
                {
                    const auto offset = stream.Position();
                    const auto count = stream.Read(bytes.data(), static_cast<int>(bytes.size()));
                    if (count == AVERROR(EIO) && offset == 65536 && stream.Position() == offset)
                    {
                        if (scenario == "changed")
                        {
                            std::cout << scenario << " passed" << std::endl;
                            return 0;
                        }
                        if (scenario == "cut" && !reopened)
                        {
                            stream.Open(offset);
                            reopened = true;
                            continue;
                        }
                    }
                    if (count <= 0 || stream.Position() != offset + count) return 4;
                    for (int i = 0; i < count; ++i)
                        if (bytes[i] != (offset + i) % 251) return 5;
                }
                if (stream.Read(bytes.data(), 1) != AVERROR_EOF) return 6;
                if (stream.Seek(65532, SEEK_SET) != 65532 ||
                    stream.Read(bytes.data(), 1) != 1 || bytes[0] != 65532 % 251) return 7;
                if (scenario == "changed" || (scenario == "cut" && !reopened)) return 11;
                std::cout << scenario << " passed" << std::endl;
                return 0;
            }
            catch (winrt::hresult_error const& e)
            {
                std::cerr << "Segment rejection: " << winrt::to_string(e.message()) << std::endl;
                return 8;
            }
        }
        if (std::string(argv[1]) == "reject")
        {
            HttpMediaInput input;
            AVDictionary* options = nullptr;
            try { input.Open(argv[2], &options, interrupt); }
            catch (winrt::hresult_error const& e)
            {
                std::cout << "Rejected " << std::hex << static_cast<uint32_t>(e.code().value) << std::endl;
                return 0;
            }
            return 2;
        }
        SecureMediaStream stream(argv[2], interrupt);
        assert(stream.Size() == 262144 && stream.Seekable());
        std::array<uint8_t, 8192> bytes{};
        assert(stream.Read(bytes.data(), bytes.size()) > 0 && bytes[0] == 0);
        assert(stream.Seek(190001, SEEK_SET) == 190001);
        assert(stream.Read(bytes.data(), bytes.size()) > 0 && bytes[0] == 190001 % 251);
        assert(stream.Seek(13, SEEK_SET) == 13);
        assert(stream.Read(bytes.data(), bytes.size()) > 0 && bytes[0] == 13);
        assert(stream.Seek(37, SEEK_SET) < 0);
        assert(stream.Seek(38, SEEK_SET) < 0);
        assert(stream.Seek(39, SEEK_SET) < 0);
        std::cout << "Ranges passed" << std::endl;
        return 0;
    }
    auto path = std::filesystem::temp_directory_path() / (winrt::to_string(winrt::to_hstring(winrt::Windows::Foundation::GuidHelper::CreateNewGuid())) + ".bin");
    {
        std::ofstream output(path, std::ios::binary | std::ios::trunc);
        for (auto index = uint32_t{0}; index < 256 * 1024; ++index)
        {
            output.put(static_cast<char>(index % 251));
        }
    }

    HttpMediaInput input;
    AVDictionary* options = nullptr;
    AVIOInterruptCB interrupt{};
    input.Open(path.string(), &options, interrupt);
    av_dict_free(&options);

    auto formatContext = avformat_alloc_context();
    assert(formatContext != nullptr);
    input.Attach(formatContext);
    assert((formatContext->flags & AVFMT_FLAG_CUSTOM_IO) != 0);

    std::array<uint8_t, 4096> buffer{};
    auto read = avio_read(formatContext->pb, buffer.data(), static_cast<int>(buffer.size()));
    assert(read == static_cast<int>(buffer.size()));
    assert(buffer[0] == 0);

    auto size = avio_size(formatContext->pb);
    assert(size == 256 * 1024);
    auto position = avio_seek(formatContext->pb, 192 * 1024, SEEK_SET);
    assert(position == 192 * 1024);
    read = avio_read(formatContext->pb, buffer.data(), static_cast<int>(buffer.size()));
    assert(read == static_cast<int>(buffer.size()));

    auto snapshot = input.Snapshot();
    assert(snapshot.EvidenceAvailable);
    assert(snapshot.Provider == "instrumented-ffmpeg-avio");
    assert(snapshot.ReadCalls >= 2);
    assert(snapshot.SeekCalls >= 2);
    assert(snapshot.SizeQueryCalls >= 1);
    assert(snapshot.DataSeekCalls >= 1);
    assert(snapshot.SeekCalls == snapshot.SizeQueryCalls + snapshot.DataSeekCalls);
    assert(snapshot.BytesRead >= buffer.size() * 2);
    assert(snapshot.SeekDistanceBytes > 0);
    assert(snapshot.DataSeekDistanceBytes == snapshot.SeekDistanceBytes);
    assert(snapshot.ReadWaitMs >= 0.0);
    assert(snapshot.SeekWaitMs >= 0.0);
    assert(snapshot.SizeQueryWaitMs >= 0.0);
    assert(snapshot.DataSeekWaitMs >= 0.0);
    assert(snapshot.ForwardDataSeekCalls == 1);
    assert(snapshot.BackwardDataSeekCalls == 0);
    assert(snapshot.NoOpDataSeekCalls == 0);
    assert(snapshot.DataSeekCalls == snapshot.ForwardDataSeekCalls +
        snapshot.BackwardDataSeekCalls + snapshot.NoOpDataSeekCalls);
    assert(snapshot.ForwardDataSeekWaitMs >= 0.0);
    assert(snapshot.BackwardDataSeekWaitMs == 0.0);
    assert(snapshot.NoOpDataSeekWaitMs == 0.0);
    assert(snapshot.ForwardDataSeekDistanceBytes == snapshot.DataSeekDistanceBytes);
    assert(snapshot.BackwardDataSeekDistanceBytes == 0);
    assert(snapshot.LastError == 0);

    avformat_free_context(formatContext);
    input.Close();
    input.Close();
    assert(!input.IsOpen());

    std::filesystem::remove(path);
    return 0;
}
