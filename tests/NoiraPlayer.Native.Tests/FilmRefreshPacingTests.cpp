#include <cassert>
#include <limits>
#include "Media/FilmRefreshPacing.h"

using namespace winrt::NoiraPlayer::Native::implementation;

namespace
{
    constexpr int64_t Frequency = 60'000'000;
    constexpr int64_t Period = 1'001'000;
    constexpr int64_t Phase = Period * 38 / 100;
    constexpr int64_t Frame = 417'083;
    constexpr int64_t Start = 100'000'000;
    constexpr int64_t Anchor = 120 * Period;
    constexpr int64_t Now = Anchor + 2 * Period;

    int64_t Audio(int64_t pts, int64_t now, int64_t nominal)
    {
        return pts - 80000 - (nominal - now) / 6;
    }

    void Present(FilmRefreshPacing& state, uint32_t id, int64_t pts, int64_t decision, uint32_t refresh,
        int64_t period = Period, int64_t delay = 0)
    {
        state.Observe({decision, decision + 60000, decision + 90000, pts - 80000, pts, delay},
            {id, id - 1, refresh, refresh, refresh * period}, decision + 100000);
    }

    // Queue one. A display sample describes the preceding submission.
    FilmRefreshPacing Learn(int64_t period = Period, int64_t phase = Period + Phase,
        int64_t delay = 0, uint32_t count = 10)
    {
        FilmRefreshPacing state(Frequency);
        for (uint32_t i = 0; i < count; ++i)
        {
            uint32_t const refresh = 98 + i * 5 / 2;
            Present(state, i + 1, Start - (10 - i) * Frame, refresh * period + phase, refresh, period, delay);
        }
        return state;
    }

    void Boundaries()
    {
        auto const due = Anchor + 4 * Period + Phase;
        auto const target = Audio(Start, Now, due);
        auto state = Learn();
        auto first = state.Wait(Start, target, Now, 0);
        assert(first && first->count() == (due - Now) / 60);
        auto early = state.Wait(Start, Audio(Start, Now + Period, due), Now + Period, 0);
        assert(early && early->count() == (due - Now - Period) / 60);
        auto ready = state.Wait(Start, Audio(Start, due, due), due, 0);
        assert(ready && !ready->count());

        // 5.38 refreshes from feedback. Never issue a wait which will have
        // invalidated the observation at wakeup, even on the first lock.
        auto stale = Learn();
        assert(!stale.Wait(Start, Audio(Start, Now, due + Period), Now, 0));
        assert(!stale.Wait(Start, target, Now + 1, 0));
        // Separately exercise the preceding decision's four-refresh limit.
        assert(!Learn(Period, Period / 4).Wait(Start, target, Now, 0));
        assert(!state.Wait(Start, target, Anchor + 5 * Period + 1, 0));
        assert(!state.Wait(Start, target, Now, 0));
        assert(!Learn().Wait(Start, Start - 100'000'000, Now, 0));
        assert(!Learn().Wait(Start, Start + 100'000'000, Now, 0));
        assert(!Learn().Wait(Start, target, Anchor, 0));
        assert(!Learn().Wait(Start, target, Now, 50000));
        assert(Learn(Period, Period + Phase, -1250000).Wait(Start, target, Now, -1250000));
        assert(!Learn().Wait(Start + 13000, target, Now, 0));
        assert(!Learn().Wait((std::numeric_limits<int64_t>::max)(), 0, Now, 0));
        assert(!Learn().Wait((std::numeric_limits<int64_t>::min)(), 0, Now, 0));
        assert(!Learn().Wait(Start, (std::numeric_limits<int64_t>::min)(), Now, 0));
        auto changed = Learn();
        assert(changed.Wait(Start, target, Now, 0));
        assert(!changed.Wait(Start, target + 200000, Now + 1, 0));
        assert(!changed.Wait(Start, target, Now + 2, 0));
        auto stopped = Learn();
        stopped.Reset();
        assert(!stopped.Wait(Start, target, Now, 0));
    }

    void Exclusions()
    {
        assert(FilmRefreshPacing::Supports(24000. / 1001, 23.976));
        for (double fps : {0., 24., 25., 30., 50., 60., 120., std::numeric_limits<double>::quiet_NaN()})
        {
            assert(!FilmRefreshPacing::Supports(fps, 23.976));
            assert(!FilmRefreshPacing::Supports(23.976, fps));
        }
        auto const target = Audio(Start, Now, Anchor + 4 * Period + Phase);
        for (auto period : {1000000, 500000, 250000, 2502500})
            assert(!Learn(period).Wait(Start, target, Now, 0));
        assert(!Learn(Period, Period + Phase, 0, 9).Wait(Start, target, Now, 0));

        auto const dec = Anchor + 4 * Period + Phase;
        for (PresentationFeedback feedback : {
            PresentationFeedback{11, 10, 123, 123, 123 * Period, true},
            {11, 10, 123, 124, 123 * Period}, {12, 11, 123, 123, 123 * Period},
            {11, 9, 123, 123, 123 * Period}, {11, 10, 122, 122, 122 * Period - Period},
            {11, 11, 123, 123, 123 * Period}, {11, 10, 125, 125, 125 * Period},
            {11, 10, 120, 120, Anchor}, {11, 10, 123, 123, Anchor + Period},
            {11, 10, 123, 123, 123 * Period + Period / 100}, {0, 0, 0, 0, 0}})
        {
            auto state = Learn();
            assert(state.Wait(Start, target, Now, 0));
            state.Observe({dec, dec + 60000, dec + 90000, Start - 80000, Start, 0}, feedback, dec + 100000);
            assert(!state.Wait(Start + Frame, Start, dec + 100000, 0));
        }
    }

    void LongRun()
    {
        auto state = Learn();
        auto prev = Anchor + Period + Phase;
        for (uint32_t i = 0; i < 15000; ++i)
        {
            const auto pts = Start + i * Frame;
            const auto nominal = Anchor + Period + Phase + (i + 1) * 5LL * Period / 2;
            const auto expected = 124 + i * 5 / 2;
            const auto due = expected * Period + Phase;
            const auto now = prev + Period / 3;
            // Emulate quantized media timestamps and a nonuniform audio read.
            const auto jitter = i ? (int64_t(i % 11) - 5) * 60000 : 0;
            auto const wait = state.Wait(pts, Audio(pts, now, nominal + jitter), now, 0);
            assert(wait && wait->count() == (due - now) / 60);
            auto const ready = state.Wait(pts, Audio(pts, due, nominal + jitter), due + 1000, 0);
            assert(ready && !ready->count());
            Present(state, 11 + i, pts, due, expected - 1);
            prev = due;
        }
    }
}

int main()
{
    Boundaries();
    Exclusions();
    LongRun();
}
