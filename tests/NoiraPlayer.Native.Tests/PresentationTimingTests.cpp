#include <cassert>
#include <cmath>
#include <initializer_list>
#include "Media/PresentationTiming.h"

using namespace winrt::NoiraPlayer::Native::implementation;

namespace
{
    constexpr int64_t Frequency = 1000000;
    struct Record
    {
        int64_t decision, submit, returned, observed;
        uint32_t id, shown, refresh;
        int64_t display, clockMinusPts;
        int latencySamples;
    };

    // Xbox frames 96..110 from the synthetic PQ study in docs/qa/xbox-av-queue-study.md.
    // QPC converted to microseconds from a common origin, IDs and refresh numbers
    // rebased. Feed the original asynchronous feedback, including unmatched IDs.
    void Replay(uint32_t limit, double hz, uint32_t matched, double wait, double lead,
        std::initializer_list<Record> rows)
    {
        PresentationTiming tracker(Frequency);
        int64_t now{};
        for (auto const& f : rows)
        {
            now = f.observed;
            tracker.Observe({f.decision, f.submit, f.returned, 10000000 + f.clockMinusPts,
                10000000, 0, f.latencySamples / 48.0}, {f.id, f.shown, f.refresh, f.refresh, f.display}, now);
        }
        auto const s = tracker.Snapshot(now, limit);
        assert(s.QueueLimit == limit && s.Submitted == rows.size());
        assert(s.WindowMatched == matched && s.WindowEstimated == matched);
        assert(std::abs(s.RefreshHz - hz) < 0.01);
        assert(std::abs(s.ReturnToDisplayMs - wait) < 0.001);
        assert(std::abs(s.OutputLeadMs - lead) < 0.001);
    }
}

int main()
{
    // 60000 ticks/s, one refresh every 1001 ticks. Queue one frame so
    // that feedback received during submit N belongs to frame N-1.
    {
        PresentationTiming film(60000);
        const uint32_t vblank[] = {100, 102, 105, 108, 110, 113, 115, 118};
        for (uint32_t n = 0; n < 8; ++n)
        {
            const auto t = int64_t(vblank[n]) * 1001;
            const auto shown = n ? vblank[n-1] : 0u;
            film.Observe({t-100, t-50, t+10, -1, int64_t(n) * 417083},
                {n+1, n, shown, shown, int64_t(shown)*1001}, t+20);
        }
        const auto c = film.Snapshot(118*1001+30,1).Cadence;
        assert(c.Possible == 6 && c.Settled == 5 && c.Checked == 5);
        assert(c.Irregular == 1 && !c.Conflicts && !c.Breaks);
        assert(c.PairsSettled == 6 && c.TwoRefresh == 3 && c.ThreeRefresh == 3);
        assert(!c.SingleRefresh && !c.OverThree && !c.PairConflicts);
        film.Reset();
        assert(!film.Snapshot(120000,1).Cadence.Possible);
    }
    {
        PresentationTiming film(60000);
        // A mismatched refresh counter makes both adjacent windows unknown.
        for (uint32_t n = 0; n < 7; ++n)
        {
            const auto t = 1001 * (50 + n * 2);
            const auto refresh = 50 + n*2 + (n == 1 ? 1u : 0u);
            const auto pts = int64_t(n + (n >= 4 ? 1 : 0)) * 417083;
            film.Observe({t-50,t-30,t+10,-1,pts},
                {n+1,n+1,refresh,refresh,t}, t+20);
        }
        const auto c = film.Snapshot(62090,1).Cadence;
        assert(c.Possible == 3 && c.Settled == 3 && c.Breaks == 1);
        assert(c.Conflicts == 2 && c.Checked == 1 && c.Irregular == 1);
        assert(c.PairConflicts == 2 && c.TwoRefresh == 4 && c.PairsSettled == 6);
    }
    {
        // A PTS break cannot hide a four-refresh hold in the pair counts.
        PresentationTiming film(60000);
        const uint32_t refresh[] = {100, 101, 105, 108};
        for (uint32_t i = 0; i < 4; ++i)
        {
            const auto t = int64_t(refresh[i]) * 1001;
            film.Observe({t-50,t-30,t+10,-1,int64_t(i + i/2)*417083},
                {i+1,i+1,refresh[i],refresh[i],t}, t+20);
        }
        const auto c = film.Snapshot(108200,1).Cadence;
        assert(!c.Checked && c.Breaks == 1 && c.PairsSettled == 3);
        assert(c.SingleRefresh == 1 && c.ThreeRefresh == 1 && c.OverThree == 1);
    }
    // Batch 35, run 02AH
    Replay(3, 23.976, 12, 124.698, 86.115, {
        {500000, 500796, 517789, 517797, 10, 7, 1000, 517421, -60000, 2395},
        {543037, 543813, 559695, 559709, 11, 8, 1001, 559130, -70000, 2398},
        {583068, 583863, 601173, 601180, 12, 9, 1002, 600838, -90000, 2398},
        {626082, 627009, 642980, 642989, 13, 10, 1003, 642547, -110000, 2398},
        {659778, 660518, 685012, 685022, 14, 11, 1004, 684255, -130000, 2398},
        {709116, 710049, 726385, 726392, 15, 12, 1005, 725964, -40000, 2398},
        {749995, 750816, 768155, 768165, 16, 13, 1006, 767672, -60000, 2398},
        {789789, 790562, 809743, 809756, 17, 14, 1007, 809381, -80000, 2398},
        {833323, 834178, 851482, 851492, 18, 15, 1008, 851089, -90000, 2398},
        {876296, 877145, 893184, 893192, 19, 16, 1009, 892797, -110000, 2399},
        {909777, 910567, 934955, 934965, 20, 17, 1010, 934505, -130000, 2399},
        {960775, 961532, 976700, 976710, 21, 18, 1011, 976214, -50000, 2399},
        {999783, 1000592, 1018316, 1018324, 22, 19, 1012, 1017922, -60000, 2399},
        {1040338, 1041181, 1060071, 1060080, 23, 20, 1013, 1059631, -80000, 2399},
        {1085270, 1086074, 1101829, 1101839, 24, 21, 1014, 1101339, -100000, 2399},
    });
    // Batch 37, run 01FH
    Replay(2, 23.976, 13, 82.993, 55.137, {
        {500000, 500896, 529234, 529242, 10, 8, 1000, 528857, -90000, 2400},
        {535558, 536601, 570984, 570994, 11, 9, 1001, 570565, -110000, 2399},
        {577418, 578472, 612981, 612990, 12, 10, 1002, 612273, -130000, 2399},
        {626924, 627806, 654789, 654804, 13, 11, 1003, 653981, -40000, 2399},
        {668943, 669773, 696109, 696118, 14, 12, 1004, 695688, -60000, 2399},
        {707695, 708567, 737913, 737920, 15, 13, 1005, 737396, -80000, 2399},
        {750716, 751579, 779525, 779537, 16, 14, 1006, 779103, -90000, 2399},
        {785696, 786714, 821231, 821244, 17, 15, 1007, 820811, -110000, 2399},
        {827497, 828544, 862951, 862960, 18, 16, 1008, 862518, -130000, 2399},
        {877699, 878584, 904771, 904777, 19, 17, 1009, 904226, -50000, 2400},
        {918709, 919625, 946340, 946347, 20, 18, 1010, 945933, -60000, 2400},
        {957707, 958487, 988023, 988031, 21, 19, 1011, 987641, -80000, 2400},
        {1001697, 1002536, 1029828, 1029850, 22, 20, 1012, 1029349, -100000, 2400},
        {1037470, 1038527, 1071819, 1071833, 23, 21, 1013, 1071057, -110000, 2400},
        {1078497, 1079575, 1113579, 1113594, 24, 22, 1014, 1112765, -130000, 2400},
    });
    // Batch 35, run 03CH
    Replay(1, 23.976, 14, 41.265, 2.783, {
        {500000, 500891, 518938, 518946, 10, 9, 1000, 518396, -90000, 2399},
        {543028, 543877, 560536, 560544, 11, 10, 1001, 560104, -110000, 2399},
        {576728, 577568, 602213, 602220, 12, 11, 1002, 601813, -130000, 2399},
        {626064, 627049, 644064, 644070, 13, 12, 1003, 643521, -40000, 2399},
        {668022, 668909, 685608, 685615, 14, 13, 1004, 685230, -60000, 2399},
        {706726, 707561, 727524, 727532, 15, 14, 1005, 726938, -80000, 2399},
        {750282, 751196, 769038, 769050, 16, 15, 1006, 768647, -90000, 2399},
        {792730, 793683, 810766, 810773, 17, 16, 1007, 810355, -110000, 2399},
        {827723, 828554, 852734, 852741, 18, 17, 1008, 852064, -130000, 2399},
        {874720, 875595, 894470, 894478, 19, 18, 1009, 893773, -50000, 2399},
        {914206, 915079, 935888, 935894, 20, 19, 1010, 935481, -60000, 2399},
        {958289, 959301, 977804, 977811, 21, 20, 1011, 977189, -80000, 2399},
        {999712, 1000540, 1019275, 1019281, 22, 21, 1012, 1018898, -100000, 2399},
        {1043383, 1044254, 1061061, 1061067, 23, 22, 1013, 1060606, -110000, 2399},
        {1078277, 1079193, 1102754, 1102760, 24, 23, 1014, 1102314, -130000, 2399},
    });
    // Batch 35, run 01BH
    Replay(3, 59.94, 14, 11.028, -44.385, {
        {500000, 500955, 501388, 501405, 10, 9, 1000, 475705, -120000, 2396},
        {550020, 551006, 551374, 551388, 11, 10, 1002, 509071, -40000, 2399},
        {591978, 593096, 593779, 593789, 12, 11, 1005, 559121, -60000, 2399},
        {629394, 630381, 630779, 630792, 13, 12, 1008, 609170, -70000, 2399},
        {674122, 675240, 675595, 675613, 14, 13, 1010, 642537, -90000, 2399},
        {710947, 711973, 712430, 712445, 15, 14, 1013, 692586, -110000, 2399},
        {749830, 750828, 751220, 751236, 16, 15, 1015, 725952, -130000, 2399},
        {800081, 801130, 801596, 801608, 17, 16, 1017, 759319, -40000, 2399},
        {841995, 843014, 843638, 843651, 18, 17, 1020, 809368, -60000, 2399},
        {881266, 882132, 882486, 882500, 19, 18, 1023, 859417, -80000, 2393},
        {922232, 923320, 923929, 923937, 20, 19, 1025, 892785, -90000, 2393},
        {958805, 959812, 960504, 960514, 21, 20, 1027, 926151, -110000, 2393},
        {1008050, 1009032, 1009383, 1009400, 22, 21, 1030, 976200, -30000, 2393},
        {1048841, 1049855, 1050271, 1050286, 23, 22, 1033, 1026250, -50000, 2393},
        {1090984, 1092014, 1092441, 1092457, 24, 23, 1035, 1059617, -60000, 2393},
    });

    PresentationTiming tracker(Frequency);
    FrameSubmission f{10000, 11000, 12000, 990000, 1000000, 0, 40};
    tracker.Observe(f, {1, 0}, 12000);
    auto s = tracker.Snapshot(12000, 1);
    assert(s.Submitted == 1 && !s.WindowMatched && !s.WindowEstimated);

    // IDs, not a queue-length guess. A signed negative wait is a valid
    // result when the displayed flip predates the submitting thread's return.
    f = {20000, 21000, 24000, 2200000, 2000000, 0, 40};
    tracker.Observe(f, {2, 2, 10, 10, 22000}, 25000);
    s = tracker.Snapshot(25000, 0);
    assert(s.WindowEstimated == 1 && !s.RefreshHz && !s.QueueLimit);
    assert(s.ReturnToDisplayMs == -2 && s.DecisionToDisplayMs == 2 && s.OutputLeadMs == -18);
    tracker.Observe({30000,31000,32000}, {3,2,10,10,22000}, 33000);
    tracker.Observe({40000,41000,42000}, {4,3,11,12,38000}, 43000);
    tracker.Observe({50000,51000,52000}, {5,4,12,12,55000}, 53000);
    tracker.Observe({60000,61000,62000}, {6,5,13,13,50000}, 63000);
    tracker.Observe({70000,71000,72000}, {7,8,14,14,71000}, 73000);
    assert(tracker.Snapshot(73000, 1).Matched == 1);
    assert(!tracker.Snapshot(273000, 1).WindowMatched);

    auto generation = s.Generation;
    tracker.Observe({290000,291000,292000}, {8,7,15,15,274000}, 293000);
    s = tracker.Snapshot(293000, 1);
    assert(s.Generation != generation && !s.Matched); // feedback drought
    generation = s.Generation;
    tracker.Observe({300000,301000,302000}, {9,8,16,16,299000,true}, 303000);
    assert(tracker.Snapshot(303000, 1).Generation != generation);
    tracker.Observe({310000,311000,312000,-1,0,1000000}, {10,9,17,17,309000}, 313000);
    s = tracker.Snapshot(313000, 1);
    assert(s.Submitted == 1 && !s.Matched); // a manual change clears pending IDs
    tracker.Observe({320000,321000,322000,-1,0,1000000}, {11,10,18,18,318000}, 323000);
    s = tracker.Snapshot(323000, 1);
    assert(s.Matched == 1 && !s.WindowEstimated && s.ReturnToDisplayMs == 6);
    tracker.Reset();
    assert(!tracker.Snapshot(323000, 1).Submitted);

    // Reuse the pending ring. An old ID, even when it aliases a live slot,
    // cannot supply a PTS. A missing engine cannot turn into a zero offset.
    for (uint32_t id = 1; id <= 80; ++id)
    {
        int64_t const t = 400000 + 10000 * id;
        tracker.Observe({t,t+1000,t+2000,1000000,2000000,1000000,id<=50?40.0:0.0},
            {id,id,id,id,t+1000}, t+2000);
    }
    s = tracker.Snapshot(1202000, 1);
    assert(s.Matched == 80 && s.Estimated == 50 && s.WindowMatched == 32);
    assert(s.RefreshHz == 100 && !s.WindowEstimated);
    tracker.Observe({1210000,1211000,1212000,-1,0,1000000}, {81,49,81,81,1211000}, 1212000);
    assert(tracker.Snapshot(1212000, 1).Matched == 80);
    tracker.Observe({1220000,1221000,1222000,-1,0,1000000}, {1,0}, 1222000);
    assert(tracker.Snapshot(1222000, 1).Submitted == 1);
    tracker.Observe({1600000,1601000,1602000}, {2,1,2,2,1230000}, 1602000);
    assert(!tracker.Snapshot(1602000, 1).Matched);
}
