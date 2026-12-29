using System;
using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Security.Cryptography;
using System.Text;
using System.Threading;
using System.Threading.Channels;
using System.Threading.Tasks;
using NoiraPlayer.Core.Emby;
using NoiraPlayer.Core.Playback;
using NoiraPlayer.Core.PlaybackQuality;

namespace NoiraPlayer.App.Services;

// The running product only emits observations. No launch parameters, test inputs,
// expected values or acknowledgements cross this boundary. Wire format in
// contracts/playback-diagnostics.json. Do not add titles, paths or exception text.
internal sealed class PlaybackEvents
{
    // Keep the original two MiB of diagnostics. Only the extra ASCII cadence
    // prefixes may extend that budget, up to one more MiB per process.
    private const int OriginalBytes = 2 * 1024 * 1024;
    internal const int MaxFileBytes = OriginalBytes + 1024 * 1024;
    private readonly Channel<(string Text, int CadenceBytes)> _lines =
        Channel.CreateBounded<(string Text, int CadenceBytes)>(
            new BoundedChannelOptions(256) { SingleReader = true, AllowSynchronousContinuations = false });
    private readonly string _nonce = Guid.NewGuid().ToString("N");
    private readonly string _identity = Environment.ProcessId.ToString(CultureInfo.InvariantCulture);
    private readonly long _epoch = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
    private readonly Stopwatch _clock = Stopwatch.StartNew();
    private long _sequence;
    private long _open;
    private int _sampling;
    private readonly Task _writer;

    internal static PlaybackEvents? Current { get; private set; }

    internal static void Start(string directory, string version)
    {
        try { Current ??= new PlaybackEvents(directory, version); }
        catch (Exception) { /* An unavailable diagnostics sink cannot prevent launch. */ }
    }

    internal PlaybackEvents(string directory, string version)
    {
        _writer = Task.Run(() => WriteAsync(directory));
        Emit(0, "launch " + version);
    }

    // Only the background task waits for I/O. Completion allows deterministic
    // draining in a short-lived process without blocking the UI at shutdown.
    internal Task CompleteAsync()
    {
        _lines.Writer.TryComplete();
        return _writer;
    }

    internal long NextOpen() => Interlocked.Increment(ref _open);

    // Best effort only. Do not wait for disk I/O in an exception handler or
    // include exception text, which may contain a URL or account information.
    internal void Unhandled(int? hresult) =>
        Emit(0, "app-unhandled " + (hresult?.ToString("X8", CultureInfo.InvariantCulture) ?? "unknown"));

    internal void Failed(long open, string? message)
    {
        // Match only known native prefixes. Even a suffix on an FFmpeg error
        // can contain a private server URL, so never forward the text.
        var category = message?.StartsWith("Network media read timed out.", StringComparison.Ordinal) == true
            ? "timeout"
            : message?.StartsWith("av_read_frame failed:", StringComparison.Ordinal) == true ? "read" : "other";
        Emit(open, "playback-failed " + category);
    }

    internal const int SamplePeriodMs = 500;
    private long Now => _epoch + _clock.ElapsedMilliseconds;

    // Called on the dispatcher. Only the native DirectX provider is passed to
    // the worker. Its strong reference keeps the WinRT engine alive while Stop
    // can still interrupt network reads. Never wait for this task at teardown.
    internal async Task<(PlaybackQualityMetricsSnapshot Metrics, PlaybackDisplayStatus? Display)?> SampleAsync(
        long open, IPlaybackQualityMetricsProvider provider, bool inspectDisplay, PlaybackState state, Func<bool> current)
    {
        if (Interlocked.Exchange(ref _sampling, 1) != 0) return null;
        try
        {
            long revision;
            lock (_lines) revision = _sequence;
            var started = Now;
            var sample = await Task.Run(() =>
            {
                if (!provider.TryGetQualityMetrics(out var metrics) || metrics == null) return default;
                var captured = Now;
                var display = inspectDisplay && provider is IPlaybackBackendDiagnostics backend
                    ? backend.DisplayStatus : null;
                return (metrics, captured, display);
            });
            // Recheck page ownership only on the dispatcher. Never backdate a
            // sample across an intervening event or count a stalled read as fresh.
            var m = sample.metrics;
            if (m == null || Now - started >= SamplePeriodMs || !current()) return null;
            var clocks = FormattableString.Invariant($"metrics {m.RenderedVideoFrames} {m.SubmittedAudioFrames} {m.AudioClockTicks}");
            var quality = FormattableString.Invariant($"quality {m.VideoPositionTicks} {m.DroppedVideoFrames} {m.SeekPrerollDroppedFrames} {m.HardwareDecodedVideoFrames} {m.SoftwareDecodedVideoFrames} {m.MaxFrameGapMs:F1} {m.RenderIntervalMsP99:F1} {m.AudioStarvedPasses} {m.VideoStarvedPasses} {state}");
            // Preserve the original clock pair and its adjacency. Emit the
            // applied value for this presentation, never the pending UI value.
            var p = m.Presentation;
            var presentation = p.Generation == 0 || state != PlaybackState.Playing ? null :
                FormattableString.Invariant($"presentation {p.Generation} {p.QueueLimit} {p.Submitted} {p.Matched} {p.Estimated} {p.WindowMatched} {p.WindowEstimated} {p.RefreshHz:F3} {p.ReturnToDisplayMs:F3} {p.DecisionToDisplayMs:F3} {p.EngineMs:F3} {p.OutputLeadMs:F3}");
            // Cadence is only meaningful for film at a confirmed 59.94 Hz.
            // The reader checks the independently reported output mode.
            var cadence = presentation != null && Math.Abs(m.ObservedVideoFrameRate - 24000.0 / 1001) <= 0.002
                ? string.Create(CultureInfo.InvariantCulture,
                    $"cadence {p.Generation} {p.Submitted} {p.CadencePossible} {p.CadenceSettled} " +
                    $"{p.CadenceChecked} {p.CadenceIrregular} {p.CadenceConflicts} {p.CadenceBreaks} " +
                    $"{p.CadencePairsSettled} {p.CadencePairConflicts} {p.CadenceSingleRefresh} " +
                    $"{p.CadenceTwoRefresh} {p.CadenceThreeRefresh} {p.CadenceOverThree}")
                : null;
            if (!TryEmit(open, clocks, quality, sample.captured, revision, m.AppliedAudioDelayTicks, presentation, cadence)) return null;
            return (m, sample.display);
        }
        catch (Exception) { return null; }
        finally { Volatile.Write(ref _sampling, 0); }
    }

    internal void Emit(long open, string value, string? paired = null) => TryEmit(open, value, paired);

    private bool TryEmit(long open, string value, string? paired, long? capturedAt = null, long? revision = null,
        long delayTicks = 0, string? presentation = null, string? cadence = null)
    {
        try
        {
            if (!Valid(value) || (paired != null && !Valid(paired))) return false;
            lock (_lines)
            {
                if (revision.HasValue && revision != _sequence) return false;
                // Count attempted writes, including queue overflow. Consumers must
                // treat gaps, rollover or a missing launch as incomplete evidence.
                var time = capturedAt ?? Now;
                string Row(string payload) => FormattableString.Invariant(
                    $"{time} {_identity} {_nonce} {++_sequence} {open} {payload}\n");
                // Prefix the same atomic write. Keep [av-offset,] metrics,
                // quality contiguous even when the display has no feedback.
                var row = cadence == null ? "" : Row(cadence);
                var cadenceBytes = row.Length;
                if (presentation != null) row += Row(presentation);
                if (delayTicks != 0) row += Row(FormattableString.Invariant($"av-offset {delayTicks}"));
                row += Row(value);
                return _lines.Writer.TryWrite((paired == null ? row : row + Row(paired), cadenceBytes));
            }
        }
        catch (Exception) { return false; }
    }

    // Restrict free text even when the native backend supplies unexpected metadata.
    private static bool Valid(string value) =>
        value.Length is > 0 and <= 1024 && value.All(c => char.IsAsciiLetterOrDigit(c) || c is ' ' or '-' or '_' or '.' or '=' or '+');

    private string Tag(string input) =>
        Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(_nonce + "\n" + input)));

    private string Address(EmbySession session) => Tag(new Uri(session.ServerUrl).AbsoluteUri.TrimEnd('/'));

    internal void Session(EmbySession? session)
    {
        try
        {
            Emit(0, session == null ? "session-missing" : $"session {Address(session)} {Tag(session.UserName)}");
        }
        catch (Exception) { }
    }

    internal void Open(long id, EmbySession session, PlaybackDescriptor descriptor)
    {
        try
        {
            Emit(id, FormattableString.Invariant(
                $"open {Address(session)} {Tag(session.UserName)} {Tag(descriptor.ItemId)} {Tag(descriptor.MediaSource.Id)} {descriptor.StartPositionTicks} {descriptor.AudioStreamIndex ?? -1} {descriptor.SubtitleStreamIndex ?? -1}"));
        }
        catch (Exception) { }
    }

    internal void Route(long id, EmbySession session, bool committed)
    {
        try { Emit(id, (committed ? "route-commit " : "route-check ") + Address(session)); }
        catch (Exception) { }
    }

    private async Task WriteAsync(string directory)
    {
        try
        {
            var file = Path.Combine(directory, $"diagnostics-{_identity}.log");
            // Retain only two preceding process logs, including across restarts.
            // Never touch other LocalState files or follow a directory tree.
            var prior = new DirectoryInfo(directory).EnumerateFiles("diagnostics-*.log")
                .Where(x => x.FullName != file && x.Name.StartsWith("diagnostics-", StringComparison.Ordinal)
                    && x.Name.EndsWith(".log", StringComparison.Ordinal)
                    && int.TryParse(x.Name.AsSpan(12, x.Name.Length - 16), NumberStyles.None, CultureInfo.InvariantCulture, out _))
                .OrderByDescending(x => x.LastWriteTimeUtc).Skip(2);
            foreach (var old in prior)
            {
                try { old.Delete(); } catch (IOException) { }
            }
            using var output = new FileStream(file, FileMode.Create, FileAccess.Write, FileShare.Read | FileShare.Delete);
            long originalBytes = 0;
            while (await _lines.Reader.WaitToReadAsync().ConfigureAwait(false))
            {
                while (_lines.Reader.TryRead(out var line))
                {
                    var bytes = Encoding.UTF8.GetBytes(line.Text);
                    var originalSize = bytes.Length - line.CadenceBytes;
                    if (originalBytes + originalSize > OriginalBytes || output.Position + bytes.Length > MaxFileBytes)
                    {
                        output.SetLength(0);
                        output.Position = 0;
                        originalBytes = 0;
                    }
                    output.Write(bytes);
                    originalBytes += originalSize;
                }
                output.Flush();
            }
        }
        catch (Exception) { _lines.Writer.TryComplete(); }
    }
}
