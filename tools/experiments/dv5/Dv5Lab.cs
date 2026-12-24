using System;
using System.Diagnostics;
using System.IO;
using NoiraPlayer.Native;
using Windows.ApplicationModel;
using Windows.Storage;
using Windows.System;
using Windows.UI;
using Windows.UI.Xaml;
using Windows.UI.Xaml.Controls;
using Windows.UI.Xaml.Media;

namespace NoiraPlayer.App;

internal static class Dv5Lab
{
    internal static Grid Create()
    {
        var surface = new SwapChainPanel();
        var label = new TextBlock
        {
            Foreground = new SolidColorBrush(Colors.White),
            FontSize = 16,
            TextWrapping = TextWrapping.Wrap,
            Text = "Noira DV5 Lab   |   Starting native playback"
        };
        var swatches = new StackPanel { Orientation = Orientation.Horizontal, Visibility = Visibility.Collapsed };
        foreach (var color in new[] { Colors.White, Colors.Red, Colors.Lime, Colors.Blue })
            swatches.Children.Add(new Border { Width = 60, Height = 24, Background = new SolidColorBrush(color) });
        var overlay = new Border
        {
            Background = new SolidColorBrush(Color.FromArgb(180, 0, 0, 0)),
            Margin = new Thickness(50), Padding = new Thickness(12),
            VerticalAlignment = VerticalAlignment.Top, Child = new StackPanel { Children = { label, swatches } }
        };
        var root = new Grid { Children = { surface, overlay } };
        var file = Path.Combine(ApplicationData.Current.LocalFolder.Path, "dv5.log");
        var revision = Package.Current.Id.Version.Revision;
        var comparing = File.Exists(Path.Combine(Package.Current.InstalledLocation.Path, "compare-dv5.txt"));
        File.WriteAllText(file, $"revision={revision} compare={comparing}\r\n");
        foreach (var name in new[] { "dv5-stages.log", "dv5-rgb.log" })
            File.WriteAllText(Path.Combine(ApplicationData.Current.LocalFolder.Path, name), string.Empty);
        var clock = Stopwatch.StartNew();
        var timer = new DispatcherTimer { Interval = TimeSpan.FromSeconds(2) };
        var engine = new NativePlaybackEngine();
        var gate = new object();
        void Log(string line)
        {
            if (clock.Elapsed.TotalMinutes > 10) return;
            lock (gate)
            {
                try { File.AppendAllText(file, $"{clock.Elapsed.TotalSeconds:F2} {line}\r\n"); }
                catch (IOException) { }
            }
        }
        void Error(Exception ex)
        {
            timer.Stop();
            label.Text = $"DV5 Lab   |   {ex.HResult:X8}   {ex.Message}";
            Log(label.Text);
        }
        Window.Current.CoreWindow.KeyDown += (_, e) =>
        {
            if (e.VirtualKey == VirtualKey.GamepadY)
                swatches.Visibility = swatches.Visibility == Visibility.Visible ? Visibility.Collapsed : Visibility.Visible;
            if (e.VirtualKey == VirtualKey.GamepadX)
                overlay.Visibility = overlay.Visibility == Visibility.Visible ? Visibility.Collapsed : Visibility.Visible;
        };
        string failure = string.Empty;
        engine.StateChanged += (state, message) =>
        {
            Log($"{state} {message}");
            if (state == NativePlaybackState.NativePlaybackState_Failed) failure = message;
        };
        double last = 0;
        bool started = false;
        surface.Loaded += async (_, _) =>
        {
            if (started) return;
            started = true;
            try
            {
                Log($"--- native graph | panel {surface.ActualWidth} x {surface.ActualHeight} scale {surface.CompositionScaleX}");
                engine.AttachSurface(surface);
                await engine.OpenAsync(new NativePlaybackOpenRequest
                {
                    ItemId = "lab", MediaSourceId = "dv5",
                    DirectStreamUrl = new Uri(Path.Combine(Package.Current.InstalledLocation.Path, "sample.mkv")).AbsoluteUri,
                    VideoFrameRate = 24000.0 / 1001
                });
                last = clock.Elapsed.TotalSeconds;
                timer.Start();
            }
            catch (Exception ex) { Error(ex); }
        };
        int pass = 1;
        var loopText = File.ReadAllText(Path.Combine(Package.Current.InstalledLocation.Path, "loop-start.txt"));
        long loopStart = long.Parse(loopText, System.Globalization.CultureInfo.InvariantCulture);
        Log($"loopTarget={loopStart}");
        ulong previous = 0;
        timer.Tick += async (_, _) =>
        {
            try
            {
                if (!string.IsNullOrEmpty(failure))
                {
                    timer.Stop();
                    label.Text = failure;
                    return;
                }
                var d = engine.DisplayStatus();
                var q = engine.QualityMetrics();
                double t = clock.Elapsed.TotalSeconds;
                double fps = (q.RenderedVideoFrames - (double)previous) / (t - last);
                previous = q.RenderedVideoFrames;
                last = t;
                double position = engine.CurrentPositionTicks() / 1e7;
                label.Text = $"DV5 v{revision}   |   HDR active {d.IsHdrOutputActive}   {d.RefreshRateHz:F2} Hz   {d.SwapChainFormat}   X hide   Y RGB\n" +
                    $"{position:F1} s    {fps:F1} fps    shown {previous}    dropped {q.DroppedVideoFrames}    audio {q.SubmittedAudioFrames}";
                double cpu = -1;
                try {
                    var report = Windows.System.Diagnostics.ProcessDiagnosticInfo.GetForCurrentProcess().CpuUsage.GetReport();
                    cpu = (report.UserTime + report.KernelTime).TotalSeconds;
                } catch (Exception) { }
                Log($"pass={pass} cpuSeconds={cpu:F3} {label.Text.Replace('\n',' ')}   {d.Message} {d.SwapChainColorSpace} available={d.IsHdrDisplayAvailable} DV={q.ObservedDolbyVisionProfile} hw={q.HardwareDecodedVideoFrames} sw={q.SoftwareDecodedVideoFrames} starved={q.VideoStarvedPasses} gap={q.MaxFrameGapMs:F1} A={q.AudioClockTicks} V={q.VideoPositionTicks} " +
                    $"decode={q.VideoDecodeDurationMsP50:F2}/{q.VideoDecodeDurationMsP95:F2} render={q.VideoRenderDurationMsP50:F2}/{q.VideoRenderDurationMsP95:F2} present={q.PresentDurationMsP50:F2}/{q.PresentDurationMsP95:F2} interval={q.RenderIntervalMsP50:F2}/{q.RenderIntervalMsP95:F2} vp={q.VideoRenderVideoProcessorFrameCount} {q.VideoDecodeDeviceMode} {d.VideoProcessorConversionStatus} cache={q.SeekPacketCacheHit} waits={q.AudioAheadWaitCount} queue={q.QueuedAudioBuffers} waitTarget={q.AudioAheadWaitPassTargetMsMax:F1} kind={q.ObservedHdrKind} seekTarget={q.SeekDemuxTargetTicks} first={q.FirstPresentedPositionTicks}");
                if (position >= Math.Max(1, engine.DurationTicks() / 1e7 - 4))
                {
                    timer.Stop();
                    await engine.SeekAsync(loopStart);
                    ++pass;
                    previous = engine.QualityMetrics().RenderedVideoFrames;
                    last = clock.Elapsed.TotalSeconds;
                    timer.Start();
                }
            }
            catch (Exception ex) { Error(ex); }
        };
        return root;
    }
}
