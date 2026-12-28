#include <cassert>
#include <initializer_list>

#include "Media/VideoPreroll.h"

using winrt::NoiraPlayer::Native::implementation::VideoPass;
using winrt::NoiraPlayer::Native::implementation::VideoPreroll;

int main()
{
    constexpr auto open = VideoPass::Open;
    constexpr auto seek = VideoPass::Seek;
    constexpr auto start = 47'500'000;
    constexpr auto candidate = VideoPreroll::ForFirstPass(open, start, true, false);
    static_assert(candidate.Pass == open && candidate.DiscardBeforeTicks == 46'500'000);
    assert(candidate.CanSkipNonReference(true, false));
    assert(!candidate.CanSkipNonReference(false, false));
    assert(!candidate.CanSkipNonReference(true, true));
    assert(!candidate.CanSkipNonReference(false, true));
    assert(!VideoPreroll{}.CanSkipNonReference(true, false));
    assert(!VideoPreroll::ForFirstPass(open, 1'000'000, true, false).CanSkipNonReference(true, false));
    assert(VideoPreroll::ForFirstPass(open, 1'000'001, true, false).CanSkipNonReference(true, false));
    assert(VideoPreroll::ForFirstPass(VideoPass::Playback, start, true, false).Pass == VideoPass::Playback);
    for (auto const pass : {open, seek})
    {
        assert(VideoPreroll::ForFirstPass(pass, 0, true, false).Pass == VideoPass::Playback);
        assert(VideoPreroll::ForFirstPass(pass, start, false, false).Pass == VideoPass::Playback);
        assert(VideoPreroll::ForFirstPass(pass, start, true, true).Pass == VideoPass::Playback);
    }
    // A short hardware seek still defers priming but cannot discard any picture.
    constexpr auto earlySeek = VideoPreroll::ForFirstPass(seek, 800'000, true, false);
    static_assert(earlySeek.Pass == seek && !earlySeek.CanSkipNonReference(true, false));
    constexpr auto priorSeek = VideoPreroll::ForFirstPass(seek, start, true, false);
    static_assert(priorSeek.CanSkipNonReference(false, true));
    return 0;
}
