#include <cassert>
#include <cstdint>
#include <vector>

#include "Media/AudioBufferAccumulator.h"

using winrt::NoiraPlayer::Native::implementation::AudioBufferAccumulator;

namespace
{
    constexpr uint32_t BytesPerSampleFrame = 8;

    std::vector<uint8_t> Pcm(uint32_t sampleCount, uint8_t value)
    {
        return std::vector<uint8_t>(
            static_cast<size_t>(sampleCount) * BytesPerSampleFrame,
            value);
    }
}

int main()
{
    AudioBufferAccumulator accumulator;

    for (uint32_t frame = 0; frame < 23; ++frame)
    {
        auto ready = accumulator.Append(Pcm(40, static_cast<uint8_t>(frame)), 40, { 1'000'000 + frame, true });
        assert(!ready.has_value());
    }

    auto coalesced = accumulator.Append(Pcm(40, 23), 40, { 1'000'023, true });
    assert(coalesced.has_value());
    assert(coalesced->SampleCount == AudioBufferAccumulator::TargetSampleCount);
    assert(coalesced->Position.Ticks == 1'000'000);
    assert(coalesced->PcmData.size() ==
        static_cast<size_t>(AudioBufferAccumulator::TargetSampleCount) * BytesPerSampleFrame);
    assert(!accumulator.Drain().has_value());

    auto completeFrame = accumulator.Append(Pcm(1'024, 7), 1'024, { 2'000'000, true });
    assert(completeFrame.has_value());
    assert(completeFrame->SampleCount == 1'024);
    assert(completeFrame->Position.Ticks == 2'000'000);

    assert(!accumulator.Append({}, 0, { 3'000'000, true }).has_value());
    assert(!accumulator.Append(Pcm(120, 9), 120, { 3'000'000, true }).has_value());
    auto tail = accumulator.Drain();
    assert(tail.has_value());
    assert(tail->SampleCount == 120);
    assert(tail->Position.Ticks == 3'000'000);

    assert(!accumulator.Append(Pcm(40, 1), 40, { 4'000'000, true }).has_value());
    accumulator.Reset();
    assert(!accumulator.Drain().has_value());

    // A later timestamp cannot authenticate the beginning of a combined buffer.
    assert(!accumulator.Append(Pcm(480, 1), 480, { 0, false }));
    auto inferred = accumulator.Append(Pcm(480, 2), 480, { 100'000, true });
    assert(inferred && !inferred->Position.HasTimestamp && inferred->Position.Ticks == 0);
    assert(!accumulator.Append(Pcm(480, 3), 480, { 200'000, true }));
    auto timed = accumulator.Append(Pcm(480, 4), 480, { 300'000, false });
    assert(timed && timed->Position.HasTimestamp && timed->Position.Ticks == 200'000);
}
