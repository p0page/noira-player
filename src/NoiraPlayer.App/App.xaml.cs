using System;
using System.IO;
using NoiraPlayer.App.Input;
using NoiraPlayer.Core.Input;
using Windows.ApplicationModel;
using Windows.ApplicationModel.Activation;
using Windows.Storage;
using Windows.UI;
using Windows.UI.Core;
using Windows.UI.ViewManagement;
using Windows.UI.Xaml;
using Windows.UI.Xaml.Controls;
using NoiraPlayer.App.Services;

namespace NoiraPlayer.App
{
    public sealed partial class App : Application
    {
        private readonly GamepadDeviceRegistry _gamepadDeviceRegistry = new();
        private CoreDispatcher? _dispatcher;
        private WeakReference<MainPage>? _browser;
#if DEBUG
        private UiThreadResponsivenessWatchdog? _uiResponsivenessWatchdog;
#endif

        public App()
        {
            UnhandledException += App_OnUnhandledException;
            WriteStartupDiagnostic("App.ctor start");

            try
            {
                InitializeComponent();
                WriteStartupDiagnostic("App.InitializeComponent completed");
            }
            catch (Exception ex)
            {
                WriteStartupDiagnostic("App.InitializeComponent exception " + FormatException(ex));
                throw;
            }

            RequiresPointerMode = ApplicationRequiresPointerMode.WhenRequested;
            InputRouter = new GlobalInputRouter(
                _gamepadDeviceRegistry.ResetInputState,
                (context, error) => InputDiagnosticsLog.Write(
                    "input consumer failed context=" + context +
                    " type=" + error.GetType().FullName +
                    " hresult=0x" + error.HResult.ToString("X8")));
            _gamepadDeviceRegistry.Input += InputRouter.Dispatch;
            _gamepadDeviceRegistry.PresenceChanged += connected =>
            {
                if (Window.Current.Content is Frame { Content: MainPage browser })
                    browser.UpdateGamepadPresence(connected);
            };
            Suspending += App_OnSuspending;
            Resuming += App_OnResuming;
            Windows.System.MemoryManager.AppMemoryUsageIncreased += OnMemoryUsageIncreased;
        }

        private async void OnMemoryUsageIncreased(object? sender, object args)
        {
            if (_dispatcher == null || Windows.System.MemoryManager.AppMemoryUsageLevel
                is not (Windows.System.AppMemoryUsageLevel.High or Windows.System.AppMemoryUsageLevel.OverLimit)) return;
            try
            {
                // Playback can cover the cached browser. Do not require a live browse input session.
                await _dispatcher.RunAsync(CoreDispatcherPriority.Normal, () =>
                {
                    if (_browser != null && _browser.TryGetTarget(out var browser))
                        browser.NotifyMemoryPressure();
                });
            }
            catch (Exception error)
            {
                WriteStartupDiagnostic("Memory pressure notification unavailable: " + error.GetType().Name);
            }
        }

        internal GlobalInputRouter InputRouter { get; }
        internal bool GamepadConnected => _gamepadDeviceRegistry.Connected;

        private void App_OnUnhandledException(object sender, Windows.UI.Xaml.UnhandledExceptionEventArgs e)
        {
            PlaybackEvents.Current?.Unhandled(e.Exception?.HResult);
            WriteStartupDiagnostic(
                "UnhandledException " +
                (e.Exception == null ? e.Message : FormatException(e.Exception)));
            PlaybackDiagnosticsLog.WriteLine(
                "UnhandledException " +
                (e.Exception == null ? e.Message : e.Exception.GetType().FullName + " " + e.Exception.Message));
        }

        protected override void OnLaunched(LaunchActivatedEventArgs e)
        {
            try
            {
                WriteStartupDiagnostic("App.OnLaunched start previousState=" + e.PreviousExecutionState);
                _dispatcher = Window.Current.Dispatcher;
                ApplicationView.GetForCurrentView().SetDesiredBoundsMode(ApplicationViewBoundsMode.UseCoreWindow);
                ApplyA3TitleBarTreatment();
                if (Windows.System.Profile.AnalyticsInfo.VersionInfo.DeviceFamily == "Windows.Xbox")
                {
                    var navigation = SystemNavigationManager.GetForCurrentView();
                    navigation.BackRequested -= OnXboxBackRequested;
                    navigation.BackRequested += OnXboxBackRequested;
                }

                var rootFrame = Window.Current.Content as Frame;
                if (rootFrame == null)
                {
                    rootFrame = new Frame();
                    Window.Current.Content = rootFrame;
                }

                if (rootFrame.Content == null)
                {
#if DEBUG
                    HarnessSession.Initialize(e.Arguments);
#endif
                    try
                    {
                        var v = Package.Current.Id.Version;
                        PlaybackEvents.Start(ApplicationData.Current.LocalFolder.Path,
                            FormattableString.Invariant($"{v.Major}.{v.Minor}.{v.Build}.{v.Revision}"));
                    }
                    catch (Exception) { /* Storage and diagnostic metadata are optional. */ }
                    rootFrame.Navigate(typeof(MainPage), e.Arguments);
                    if (rootFrame.Content is MainPage browser) _browser = new WeakReference<MainPage>(browser);
                }
                else if (rootFrame.Content is MainPage mainPage)
                {
                    mainPage.NavigateHome();
                }

                Window.Current.Activate();
                _gamepadDeviceRegistry.Start();
#if DEBUG
                if (_uiResponsivenessWatchdog == null)
                {
                    _uiResponsivenessWatchdog = new UiThreadResponsivenessWatchdog(
                        Window.Current.Dispatcher,
                        Path.Combine(ApplicationData.Current.LocalFolder.Path, UiThreadResponsivenessWatchdog.FileName));
                    _uiResponsivenessWatchdog.Start();
                }
#endif
                WriteStartupDiagnostic("App.OnLaunched completed");
            }
            catch (Exception ex)
            {
                WriteStartupDiagnostic("App.OnLaunched exception " + FormatException(ex));
                throw;
            }
        }

        // The gamepad pump already routes B to the active page. Consume the
        // system fallback even during a focus handoff, never dispatch B twice.
        private static void OnXboxBackRequested(object? sender, BackRequestedEventArgs args)
        {
            args.Handled = true;
        }

        private async void App_OnSuspending(object sender, SuspendingEventArgs e)
        {
            var deferral = e.SuspendingOperation.GetDeferral();
            try
            {
                if (Window.Current.Content is Frame { Content: MainPage browser })
                    browser.SuspendReadyCheck();
                _gamepadDeviceRegistry.Stop();
                PlaybackEvents.Current?.Emit(0, "system-suspending");
#if DEBUG
                HarnessSession.Mark("system-suspending");
#endif
                if (Window.Current.Content is Frame { Content: Views.PlaybackPage playback })
                    await playback.SuspendPlaybackAsync(e.SuspendingOperation.Deadline);
            }
            catch (Exception error)
            {
                InputDiagnosticsLog.Write("Suspend failed " + error.GetType().Name);
            }
            finally { deferral.Complete(); }
        }

        private async void App_OnResuming(object? sender, object e)
        {
            // Resuming can run off the XAML thread. Never look up Window.Current
            // or touch a DispatcherTimer until the launch dispatcher owns us.
            if (_dispatcher == null) return;
            try
            {
                await _dispatcher.RunAsync(CoreDispatcherPriority.Normal, () =>
                {
                    try { _gamepadDeviceRegistry.Start(); }
                    catch (Exception error) { InputDiagnosticsLog.Write("Gamepad resume failed " + error.GetType().Name); }
                    if (Window.Current.Content is Frame { Content: Views.PlaybackPage playback })
                        playback.ReturnFromSuspension();
                    else if (Window.Current.Content is Frame { Content: MainPage browser })
                        browser.ResumeReadyCheck();
                });
            }
            catch (Exception error)
            {
                InputDiagnosticsLog.Write("Resume failed " + error.GetType().Name);
            }
        }

        private static string FormatException(Exception ex)
        {
            return ex.GetType().FullName + " " + ex.Message + Environment.NewLine + ex.StackTrace;
        }

        private static void ApplyA3TitleBarTreatment()
        {
            var titleBar = ApplicationView.GetForCurrentView().TitleBar;
            var canvas = Color.FromArgb(255, 5, 7, 10);
            var surface = Color.FromArgb(255, 16, 22, 28);
            var text = Color.FromArgb(255, 238, 243, 246);
            var muted = Color.FromArgb(255, 169, 179, 186);

            titleBar.BackgroundColor = canvas;
            titleBar.ForegroundColor = text;
            titleBar.InactiveBackgroundColor = canvas;
            titleBar.InactiveForegroundColor = muted;
            titleBar.ButtonBackgroundColor = canvas;
            titleBar.ButtonForegroundColor = text;
            titleBar.ButtonHoverBackgroundColor = surface;
            titleBar.ButtonHoverForegroundColor = text;
            titleBar.ButtonPressedBackgroundColor = surface;
            titleBar.ButtonPressedForegroundColor = text;
            titleBar.ButtonInactiveBackgroundColor = canvas;
            titleBar.ButtonInactiveForegroundColor = muted;
        }

        [System.Diagnostics.Conditional("DEBUG")]
        private static void WriteStartupDiagnostic(string message)
        {
            var line = DateTimeOffset.Now.ToString("O") + " " + (message ?? "") + Environment.NewLine;
            TryAppendStartupDiagnostic(Path.Combine(Path.GetTempPath(), "NoiraPlayer-startup-diagnostics.log"), line);

            try
            {
                var path = Path.Combine(ApplicationData.Current.LocalFolder.Path, "startup-diagnostics.log");
                TryAppendStartupDiagnostic(path, line);
            }
            catch
            {
            }
        }

        private static void TryAppendStartupDiagnostic(string path, string line)
        {
            try
            {
                File.AppendAllText(path, line);
            }
            catch
            {
            }
        }
    }
}
