#include <cassert>
#include <optional>

#include "Media/AudioFrameTimeline.h"

using winrt::NoiraPlayer::Native::implementation::AudioFrameTimeline;

int main()
{
    AudioFrameTimeline timeline;
    timeline.Reset(25'033'333);

    auto firstMissingTimestamp = timeline.Resolve(std::nullopt, 40, 48'000);
    assert(!firstMissingTimestamp.HasTimestamp);
    assert(firstMissingTimestamp.Ticks == 25'033'333);

    auto secondMissingTimestamp = timeline.Resolve(std::nullopt, 40, 48'000);
    assert(!secondMissingTimestamp.HasTimestamp);
    assert(secondMissingTimestamp.Ticks == 25'041'666);

    auto explicitTimestamp = timeline.Resolve(30'000'000, 1'536, 48'000);
    assert(explicitTimestamp.HasTimestamp);
    assert(explicitTimestamp.Ticks == 30'000'000);

    auto afterExplicitTimestamp = timeline.Resolve(std::nullopt, 1'536, 48'000);
    assert(!afterExplicitTimestamp.HasTimestamp);
    assert(afterExplicitTimestamp.Ticks == 30'320'000);

    timeline.Reset(-1);
    auto reset = timeline.Resolve(std::nullopt, 0, 0);
    assert(!reset.HasTimestamp && reset.Ticks == 0);
    auto negative = timeline.Resolve(-1, 960, 48'000);
    assert(!negative.HasTimestamp && negative.Ticks == 0);
}
