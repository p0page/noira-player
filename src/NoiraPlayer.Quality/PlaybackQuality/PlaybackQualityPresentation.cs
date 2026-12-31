namespace NoiraPlayer.Core.PlaybackQuality
{
    // Optional driver feedback. Time deltas and estimates are nullable so a
    // disconnected / headless surface never serializes a fictitious zero lag.
    public sealed class PlaybackQualityPresentation
    {
        public string State { get; set; } = "unavailable";
        public uint Generation { get; set; }
        public uint? QueueLimit { get; set; }
        public ulong Submitted { get; set; }
        public ulong Matched { get; set; }
        public ulong Estimated { get; set; }
        public uint WindowMatched { get; set; }
        public uint WindowEstimated { get; set; }
        public double? RefreshHz { get; set; }
        public double? ReturnToDisplayMs { get; set; }
        public double? DecisionToDisplayMs { get; set; }
        public double? EngineMs { get; set; }
        // Positive means estimated audio lead. ClockDeltaMs in the historical
        // analysis has the opposite sign and samples a different point in time.
        public double? OutputLeadMs { get; set; }
        public double AppliedDelayMs { get; set; }
        public double? ResidualMs { get; set; }

        internal static PlaybackQualityPresentation? From(PlaybackQualityMetricsSnapshot metrics)
        {
            var p = metrics.Presentation;
            if (p.Generation == 0) return null;
            var appliedMs = metrics.AppliedAudioDelayTicks / 10000.0;
            var display = p.WindowMatched > 0;
            var audio = display && p.WindowEstimated > 0 && p.EngineMs > 0;
            return new PlaybackQualityPresentation
            {
                State = !display ? "unavailable" : audio && p.WindowEstimated >= 8 ? "measured" : "partial",
                Generation = p.Generation,
                QueueLimit = p.QueueLimit == 0 ? null : p.QueueLimit,
                Submitted = p.Submitted,
                Matched = p.Matched,
                Estimated = p.Estimated,
                WindowMatched = p.WindowMatched,
                WindowEstimated = p.WindowEstimated,
                RefreshHz = display && p.RefreshHz > 0 ? p.RefreshHz : null,
                ReturnToDisplayMs = display ? p.ReturnToDisplayMs : null,
                DecisionToDisplayMs = display ? p.DecisionToDisplayMs : null,
                EngineMs = audio ? p.EngineMs : null,
                OutputLeadMs = audio ? p.OutputLeadMs : null,
                AppliedDelayMs = appliedMs,
                ResidualMs = audio ? p.OutputLeadMs + appliedMs : null
            };
        }
    }
}
