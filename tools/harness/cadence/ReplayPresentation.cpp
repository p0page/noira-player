// Offline differential test. Supply the production header on the include path.
// Receives validated numeric submissions only, never raw application logs.
#include "PresentationTiming.h"

#include <iomanip>
#include <iostream>

using namespace winrt::NoiraPlayer::Native::implementation;

int main()
{
    std::ios::sync_with_stdio(false);
    std::cin.tie(nullptr);
    std::cout << std::setprecision(15);
    int64_t frequency{};
    size_t count{};
    while (std::cin >> frequency >> count)
    {
        PresentationTiming timing(frequency);
        for (size_t i = 0; i < count; ++i)
        {
            bool reset{};
            FrameSubmission f{};
            PresentationFeedback d{};
            int64_t now{};
            if (!(std::cin >> reset >> f.DecisionQpc >> f.SubmitQpc >> f.ReturnQpc
                >> f.AudioTicks >> f.VideoTicks >> f.ManualTicks >> f.EngineMs
                >> d.SubmittedId >> d.DisplayedId >> d.PresentRefresh >> d.SyncRefresh
                >> d.SyncQpc >> d.Disjoint >> now)) return 2;
            if (reset) timing.Reset();
            timing.Observe(f, d, now);
            const auto p = timing.Snapshot(now, 1);
            const auto& c = p.Cadence;
            std::cout << p.Generation << ' ' << p.Submitted << ' ' << p.Matched << ' '
                      << p.Estimated << ' ' << p.WindowMatched << ' ' << p.WindowEstimated
                      << ' ' << p.EngineMs << ' ' << p.OutputLeadMs << ' ' << c.Possible
                      << ' ' << c.Settled << ' ' << c.Checked << ' ' << c.Irregular << ' '
                      << c.Conflicts << ' ' << c.Breaks << ' ' << c.PairsSettled
                      << ' ' << c.PairConflicts << ' ' << c.SingleRefresh << ' ' << c.TwoRefresh
                      << ' ' << c.ThreeRefresh << ' ' << c.OverThree << '\n';
        }
    }
    return std::cin.eof() ? 0 : 2;
}
