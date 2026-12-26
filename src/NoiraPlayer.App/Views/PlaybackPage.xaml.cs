using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Linq;
using System.Net.Http;
using System.Threading.Tasks;
using NoiraPlayer.App.Navigation;
using NoiraPlayer.App.Playback;
using NoiraPlayer.App.Services;
using NoiraPlayer.App.Storage;
using NoiraPlayer.Core.Diagnostics;
using NoiraPlayer.Core.Emby;
using NoiraPlayer.Core.Input;
using NoiraPlayer.Core.Playback;
using NoiraPlayer.Core.PlaybackQuality;
using Windows.Media.Protection;
using Windows.Storage;
using Windows.System;
using Windows.UI.Core;
using Windows.UI.Xaml;
using Windows.UI.Xaml.Controls;
using Windows.UI.Xaml.Controls.Primitives;
using Windows.UI.Xaml.Input;
using Windows.UI.Xaml.Media;
using Windows.UI.Xaml.Navigation;
using CorePlaybackState = NoiraPlayer.Core.Playback.PlaybackState;

namespace NoiraPlayer.App.Views
{
    public sealed partial class PlaybackPage : Page
    {
        public static event EventHandler? TeardownCompleted;

        private const string DemoItemId = "manual-direct-stream";
        private static readonly bool UseNativePlaybackBackend = true;
        private readonly PlaybackSeekGesture _seekGesture = new();
        private long? _seekingTo;
        private readonly DispatcherTimer _seekTimer = new();
        private readonly DispatcherTimer _pauseFlashTimer = new() { Interval = TimeSpan.FromMilliseconds(750) };
        private bool _showingPause;
        private readonly PlaybackTransportNavigation _transportNavigation = new();
        private static readonly TimeSpan ProgressInterval = TimeSpan.FromSeconds(10);

        private readonly IPlaybackBackend _backend;
        private readonly IDisposable? _disposableBackend;
        private readonly PlaybackOrchestrator _orchestrator;
        private readonly ApplicationDataSessionStore _sessionStore = new ApplicationDataSessionStore();
        private readonly PlaybackPreferenceStore _playbackPreferences = new PlaybackPreferenceStore();
        private readonly TaskCompletionSource<bool> _nativeSurfaceReadySource = new TaskCompletionSource<bool>();
        private readonly DispatcherTimer _progressTimer;
        private readonly DispatcherTimer _timelineTimer = new DispatcherTimer
        {
            Interval = TimeSpan.FromMilliseconds(250)
        };
        private static readonly TimeSpan OverlayTimeout = TimeSpan.FromSeconds(5);
        private readonly Stopwatch _overlayIdle = new Stopwatch();
        private WinRtNativePlaybackEngine? _nativeEngine;
        private HttpClient? _httpClient;
        private EmbyApiClient? _embyClient;
        private EmbySession? _session;
        private PlaybackLaunchRequest? _launchRequest;
        private string _currentItemName = "";
        private long _durationTicks;
        private long _fallbackDurationTicks;
        private bool _hasPlaybackContext;
        private bool _infoVisible;
        private bool _suspended;
        private readonly PlaybackSessionCoordinator _playback;
        private readonly PlaybackReportQueue _reports;
        // Navigation is serialized by MainPage. Only HTTP waits on this bounded tail.
        private static Task _previousReports = Task.CompletedTask;
        private bool _leaving => _playback.Leaving;
        private bool _updatingStreamControls;
        private PlaybackOpeningSelection? _opening;
        private string _menuSource = "";
        private bool _refreshAfterPopup;
        private bool _openingInteraction;
        private string? _pendingEncodingReset;
        private bool _retryAvailable;
        private bool _retryRequiresLogin;
        private IReadOnlyList<EmbyMediaSource> _recoverySources = Array.Empty<EmbyMediaSource>();
        private bool _retrying;
        private PlaybackDescriptor? MenuDescriptor => _opening?.Menu ?? _orchestrator.CurrentDescriptor;
        private bool _updatingProgressSlider;
        private uint? _progressPointer;
        private bool _overlayVisible;
        private bool _moreVisible => _transportNavigation.DrawerOrigin.HasValue;
        private bool _keyHandlerAttached;
        private IDisposable? _inputRegistration;
        private readonly DispatcherTimer _scrubFeedbackTimer = new()
        {
            Interval = TimeSpan.FromMilliseconds(1300)
        };
        private VirtualKey? _handledMoreDrawerComboBoxDirectionalKey;
        private DateTimeOffset _handledMoreDrawerComboBoxDirectionalKeyAt;
        private double _nativeSurfaceAttachedWidth;
        private double _nativeSurfaceAttachedHeight;
        internal PlaybackSessionRequest? ReturnProgress => _playback.ReturnProgress;
        internal Task<string> StopReport { get; private set; } = Task.FromResult("unknown");
        internal string? PlaybackId => _launchRequest?.PlaybackId;
        internal bool ResumeAfterLogin { get; private set; }

        private void OnSessionExpired(string accountId)
        {
            _ = Dispatcher.RunAsync(CoreDispatcherPriority.Normal, () =>
            {
                if (_leaving || _session?.LocalAccountId != accountId || !SessionRecovery.Shared.IsExpired(accountId)) return;
                SessionNotice.Text = AppLanguage.Text("登录已失效，进度暂未同步。退出播放后可重新登录。",
                    "Sign-in expired. Progress is not synced. Sign in again after leaving playback.");
                SessionNotice.Visibility = Visibility.Visible;
                _retryRequiresLogin = true;
                RetryLabel.Text = AppLanguage.Text("重新登录并继续", "Sign in and resume");
                ToolTipService.SetToolTip(RetryButton, RetryLabel.Text);
                Windows.UI.Xaml.Automation.AutomationProperties.SetName(RetryButton, RetryLabel.Text);
            });
        }

        internal bool PlaybackCompleted => _playback.Completed;
        private string _lastPlaybackFailureMessage = "";
        private ManualDirectStreamInitialFocusTarget? _pendingManualDirectStreamFocusTarget;
        private int _pendingManualDirectStreamFocusAttempts;
        private bool _manualDirectStreamPageLoaded;
        private readonly Thickness _transportMargin;
        private readonly Thickness _drawerMargin;

        public PlaybackPage()
        {
#if DEBUG
            HarnessSession.Mark("xaml");
#endif
            InitializeComponent();
            LocalizeControls();
            foreach (int page in SubtitleEncoding.Choices)
            {
                SubtitleEncodingBox.Items.Add(page switch
                {
                    SubtitleEncoding.Auto => AppLanguage.Text("自动", "Auto"),
                    54936 => AppLanguage.Text("简体中文 · GB18030", "Chinese · GB18030"),
                    936 => AppLanguage.Text("简体中文 · GBK / GB2312", "Chinese · GBK / GB2312"),
                    950 => AppLanguage.Text("繁体中文 · Big5", "Traditional Chinese · Big5"),
                    _ => SubtitleEncoding.Name(page)
                });
            }
            PreviewKeyDown += (_, args) =>
            {
                var key = args.OriginalKey;
                if (_routeMenuOpen)
                {
                    if (IsRouteMenuKey(key) || IsGamepadVirtualKey(key)) args.Handled = true;
                    return;
                }
                if (OwnsTransportDirection(key) ||
                    (_moreVisible && key == VirtualKey.GamepadA && !IsAnyMoreDrawerComboBoxOpen()) ||
                    (OnTimeline && TryMapPlaybackShortcut(key) is PlaybackOverlayShortcut.Accept or PlaybackOverlayShortcut.Cancel) ||
                    (IsGamepadVirtualKey(key) &&
                     (ShouldProcessMoreDrawerDirectionalKey(key) || ShouldActivateTransportControl(key))))
                {
                    args.Handled = true;
                }
            };
            foreach (var picker in new[] { SourceBox, AudioStreamBox, SubtitleStreamBox, SubtitleEncodingBox })
            {
                picker.DropDownOpened += (_, _) => UpdateMoreDrawerFocusVisuals(null);
                picker.DropDownClosed += (_, _) =>
                {
                    if (_refreshAfterPopup)
                        _ = Dispatcher.RunAsync(CoreDispatcherPriority.Normal, () =>
                        {
                            if (_refreshAfterPopup && !_leaving) UpdateStreamControls();
                        });
                    if (_moreVisible) UpdateMoreDrawerFocusVisuals(GetFocusedMoreDrawerTarget());
                };
            }
            _scrubFeedbackTimer.Tick += ScrubFeedbackTimer_OnTick;
            _seekTimer.Tick += SeekTimer_OnTick;
            _pauseFlashTimer.Tick += PauseFlashTimer_OnTick;
            // Slider and Thumb handle these events themselves. A stationary drag
            // must not time out and return focus to the buttons under the pointer.
            ProgressSlider.AddHandler(PointerPressedEvent, new PointerEventHandler((_, e) =>
            {
                _progressPointer = e.Pointer.PointerId;
                FocusTransportTarget(PlaybackTransportFocusTarget.Timeline);
            }), true);
            PointerEventHandler endDrag = (_, e) =>
            {
                if (_progressPointer == e.Pointer.PointerId) _progressPointer = null;
            };
            ProgressSlider.AddHandler(PointerReleasedEvent, endDrag, true);
            ProgressSlider.AddHandler(PointerCanceledEvent, endDrag, true);
            ProgressSlider.AddHandler(PointerCaptureLostEvent, endDrag, true);
            PlaybackTransportStrip.SizeChanged += (_, args) =>
            {
                if (args.NewSize.Width > 0 && args.NewSize.Height > 0 &&
                    Windows.System.Profile.AnalyticsInfo.VersionInfo.DeviceFamily == "Windows.Xbox")
                    NoiraPlayer.App.Input.InputDiagnosticsLog.Write($"layout playback={ActualWidth}x{ActualHeight} " +
                        $"transport={args.NewSize.Width}x{args.NewSize.Height}");
            };
            // XAML resolves the typed values. Unboxing a ResourceDictionary entry as
            // Thickness can fail with E_NOINTERFACE on the NativeAOT projection.
            _transportMargin = PlaybackTransportStrip.Margin;
            _drawerMargin = MoreDrawer.Margin;

            if (UseNativePlaybackBackend)
            {
                var nativeEngine = new WinRtNativePlaybackEngine(new NoiraPlayer.Native.NativePlaybackEngine());
                _nativeEngine = nativeEngine;
                _backend = new NativeDirectXPlaybackBackend(nativeEngine);
                NativeSurface.Visibility = Visibility.Visible;
                PlayerElement.Visibility = Visibility.Collapsed;
            }
            else
            {
                var systemBackend = new SystemMediaPlaybackBackend(PlayerElement);
                _backend = systemBackend;
                _disposableBackend = systemBackend;
                NativeSurface.Visibility = Visibility.Collapsed;
                PlayerElement.Visibility = Visibility.Visible;
            }

            _orchestrator = new PlaybackOrchestrator(_backend, LoadPlaybackSubtitleAsync);
            _reports = new PlaybackReportQueue(message => PlaybackDiagnosticsLog.WriteLine(message), _previousReports);
            _playback = new PlaybackSessionCoordinator(_orchestrator, () => _backend.CurrentPositionTicks, _reports);
            _orchestrator.StateChanged += Orchestrator_OnStateChanged;
            _progressTimer = new DispatcherTimer
            {
                Interval = ProgressInterval
            };
            _progressTimer.Tick += ProgressTimer_OnTick;
            // Local UI cadence is independent of the Emby reporting interval.
            _timelineTimer.Tick += TimelineTimer_OnTick;
            NativeSurface.SizeChanged += NativeSurface_OnSizeChanged;
            SizeChanged += (_, _) => UpdateOverlayPlacement();
            PlaybackTransportStrip.SizeChanged += (_, _) => UpdateSubtitleInset();
            MoreDrawer.SizeChanged += (_, _) => UpdateSubtitleInset();
            ManualDebugPanel.SizeChanged += (_, _) => UpdateOverlayPlacement();
            MoreMenuViewport.SizeChanged += (_, _) => QueueDrawerReveal();
            MoreMenuPanel.SizeChanged += (_, _) => QueueDrawerReveal();
            Loaded += PlaybackPage_OnLoaded;
            Unloaded += PlaybackPage_OnUnloaded;

            NowPlayingBlock.Text = AppLanguage.Text("就绪", "Ready");
#if DEBUG
            HarnessSession.Mark("controls");
#endif
            UpdateStatus(CorePlaybackState.Stopped);
            UpdateControlStates();
            UpdateStreamControlStates();
        }

        private void LocalizeControls()
        {
            Language = AppLanguage.Current;
            if (AppLanguage.Current != "en-US") return;
            static void Label(Control control, string label)
            {
                Windows.UI.Xaml.Automation.AutomationProperties.SetName(control, label);
                ToolTipService.SetToolTip(control, label);
            }
            Label(StopButton, "Stop and return");
            Label(ProgressSlider, "Playback position");
            Windows.UI.Xaml.Automation.AutomationProperties.SetHelpText(ProgressSlider,
                "Seek with Left and Right. Press Down to return to playback controls.");
            Label(RouteButton, "Switch route");
            Label(CloseRouteMenuButton, "Close routes");
            Label(SourceButton, "Change source");
            Label(AudioButton, "Change audio");
            Label(SubtitleButton, "Change subtitles");
            Label(SeekBackButton, "Back 10 seconds");
            Label(SeekForwardButton, "Forward 10 seconds");
            Label(PauseButton, "Pause");
            Label(ResumeButton, "Resume");
            Label(RetryButton, "Retry playback");
            RetryLabel.Text = "Retry";
            Label(MoreButton, "Playback options");
            Label(CloseOptionsButton, "Close");
            Label(InfoButton, "Playback info");
            Label(SourceBox, "Source");
            Label(AudioStreamBox, "Audio");
            Label(SubtitleStreamBox, "Subtitles");
            Label(SubtitleEncodingBox, "Subtitle encoding");
            SubtitleEncodingBoxLabel.Text = "Subtitle encoding";
            SourceBoxLabel.Text = "Source";
            AudioStreamBoxLabel.Text = "Audio";
            SubtitleStreamBoxLabel.Text = "Subtitles";
            InfoLabel.Text = "Playback info";
            OptionsTitle.Text = "Playback options";
            SeekForwardLabel.Text = SeekBackLabel.Text = "10 s";
        }

        private void PlaybackPage_OnLoaded(object sender, RoutedEventArgs e)
        {
            SessionRecovery.Shared.Expired += OnSessionExpired;
            _manualDirectStreamPageLoaded = true;
            PlaybackDiagnosticsLog.WriteLine(
                "Playback page loaded surface=" + NativeSurface.ActualWidth + "x" + NativeSurface.ActualHeight);
            AttachPlaybackInput();
            AttachPlaybackKeyHandler();
            if (_opening != null && !_moreVisible && _overlayVisible)
                FocusTransportTarget(GetDefaultTransportFocusTarget());
            TrySignalNativeSurfaceReady();
            AttachNativeSurface();
            ApplyPendingManualDirectStreamInitialFocus();
        }

        private void NativeSurface_OnSizeChanged(object sender, SizeChangedEventArgs e)
        {
            TrySignalNativeSurfaceReady();
            AttachNativeSurface();
        }

        private void AttachPlaybackKeyHandler()
        {
            if (_keyHandlerAttached)
            {
                return;
            }

            Window.Current.CoreWindow.KeyDown += PlaybackPage_OnCoreWindowKeyDown;
            Window.Current.CoreWindow.KeyUp += PlaybackPage_OnCoreWindowKeyUp;
            _keyHandlerAttached = true;
        }

        private void AttachPlaybackInput()
        {
            if (_inputRegistration != null)
            {
                return;
            }

            _inputRegistration = ((App)Application.Current).InputRouter.Register(
                InputContext.NativePlayback,
                PlaybackPage_OnGamepadInput);
        }

        private void DetachPlaybackInput()
        {
            var registration = _inputRegistration;
            _inputRegistration = null;
            registration?.Dispose();
        }

        private void DetachPlaybackKeyHandler()
        {
            if (!_keyHandlerAttached)
            {
                return;
            }

            Window.Current.CoreWindow.KeyDown -= PlaybackPage_OnCoreWindowKeyDown;
            Window.Current.CoreWindow.KeyUp -= PlaybackPage_OnCoreWindowKeyUp;
            CancelScrub();
            _keyHandlerAttached = false;
        }

        private async Task EnsureNativeSurfaceReadyAsync()
        {
            if (_nativeEngine == null)
            {
                return;
            }

            if (!IsNativeSurfaceReady())
            {
                await _nativeSurfaceReadySource.Task.WaitAsync(_playback.OpenToken);
            }

            AttachNativeSurface();
        }

        private void AttachNativeSurface()
        {
            if (_nativeEngine == null || !IsNativeSurfaceReady())
            {
                return;
            }

            if (Math.Abs(NativeSurface.ActualWidth - _nativeSurfaceAttachedWidth) < 0.5 &&
                Math.Abs(NativeSurface.ActualHeight - _nativeSurfaceAttachedHeight) < 0.5)
            {
                return;
            }

            _nativeEngine.AttachSurface(NativeSurface);
            _nativeSurfaceAttachedWidth = NativeSurface.ActualWidth;
            _nativeSurfaceAttachedHeight = NativeSurface.ActualHeight;
        }

        private bool IsNativeSurfaceReady()
        {
            return NativeSurface.ActualWidth > 0 && NativeSurface.ActualHeight > 0;
        }

        private void TrySignalNativeSurfaceReady()
        {
            if (IsNativeSurfaceReady())
            {
                _nativeSurfaceReadySource.TrySetResult(true);
            }
        }

        protected override void OnNavigatedTo(NavigationEventArgs e)
        {
            base.OnNavigatedTo(e);
#if DEBUG
            HarnessSession.Mark("navigated");
#endif
            _launchRequest = e.Parameter as PlaybackLaunchRequest;
            var manualLaunchOptions = e.Parameter as ManualDirectStreamLaunchOptions;
            PlaybackDiagnosticsLog.WriteLine(
                "Playback navigated launch=" + (_launchRequest != null) +
                " item=" + (_launchRequest == null ? "" : _launchRequest.ItemId) +
                " source=" + (_launchRequest == null ? "" : _launchRequest.MediaSourceId) +
                " direct=" + (_launchRequest != null && _launchRequest.HasDirectStreamUrl));
            if (_launchRequest == null)
            {
                NowPlayingBlock.Text = AppLanguage.Text("手动直连播放", "Manual Direct Stream");
                ManualDebugPanel.Visibility = Visibility.Visible;
                StreamUrlBox.Text = manualLaunchOptions == null ? "" : manualLaunchOptions.StreamUrl;
                StreamUrlBox.IsEnabled = true;
                UpdateControlStates();
                ShowOverlay();
                QueueManualDirectStreamInitialFocus(
                    ManualDirectStreamInputPolicy.GetInitialFocusTarget(ManualStartButton.IsEnabled));
                if (manualLaunchOptions != null &&
                    manualLaunchOptions.AutoStart &&
                    ManualStartButton.IsEnabled)
                {
                    _ = RunPlaybackCommandAsync(StartManualPlaybackAsync);
                }

                return;
            }

            _currentItemName = _launchRequest.ItemName;
            NowPlayingBlock.Text = string.IsNullOrWhiteSpace(_currentItemName)
                ? GetLaunchRequestDisplayName(_launchRequest)
                : _currentItemName;
            StreamUrlBox.Text = "";
            StreamUrlBox.IsEnabled = false;
            if (!_launchRequest.IsQualityRun && !_launchRequest.HasDirectStreamUrl)
            {
                _playback.PrepareItem(_launchRequest);
                PrepareOpening(_launchRequest);
            }
            _ = RunPlaybackCommandAsync(() => StartLaunchRequestPlaybackAsync(_launchRequest), opening: true);
        }

        private async void Start_OnClick(object sender, RoutedEventArgs e)
        {
            await RunPlaybackCommandAsync(StartPlaybackAsync);
        }

        private async void Pause_OnClick(object sender, RoutedEventArgs e)
        {
            await RunPlaybackCommandAsync(PausePlaybackAsync);
        }

        private async void Resume_OnClick(object sender, RoutedEventArgs e)
        {
            await RunPlaybackCommandAsync(ResumePlaybackAsync);
        }

        private void PrepareOpening(PlaybackLaunchRequest request)
        {
            _openingInteraction = false;
            _opening = new PlaybackOpeningSelection(request.ItemId, request.StartPositionTicks,
                request.MediaSourceId, request.AudioStreamIndex, request.SubtitleStreamIndex,
                request.SubtitleLanguage, request.Preview, request.RequireMediaSource);
            UpdateStatus(CorePlaybackState.Opening);
            UpdateStreamControls();
            UpdateControlStates();
            ShowOverlay(false);
        }

        private async void Retry_OnClick(object sender, RoutedEventArgs e)
        {
            await RetryPlaybackAsync();
        }

        private Task RetryPlaybackAsync(string? sourceId = null)
        {
            if (!_retryAvailable) return Task.CompletedTask;
            if (_session != null && SessionRecovery.Shared.IsExpired(_session.LocalAccountId))
            {
                if (sourceId != null || !_retryRequiresLogin)
                {
                    OfferRenewal(PlaybackTransportFocusTarget.Retry);
                    return Task.CompletedTask;
                }
                ResumeAfterLogin = true;
                return StopAndReturnAsync();
            }
            return RunPlaybackCommandAsync(() => RetryItemAsync(sourceId), opening: true);
        }

        private async Task RetryItemAsync(string? sourceId)
        {
            var request = _playback.PrepareRetry(sourceId);
            if (request == null) return;
            _retrying = true;
            try
            {
                if (_moreVisible) CloseMoreDrawer();
                PrepareOpening(request);
                await StartLaunchRequestPlaybackAsync(request);
            }
            finally { _retrying = false; }
        }

        private async void Stop_OnClick(object sender, RoutedEventArgs e)
        {
            await StopAndReturnAsync();
        }

        private async Task StopAndReturnAsync()
        {
            if (_launchRequest != null && Frame?.CanGoBack == true)
            {
                Frame.GoBack();
                return;
            }

            await RunPlaybackCommandAsync(StopPlaybackAsync);
        }

        private void Track_OnClick(object sender, RoutedEventArgs e)
        {
            if (TryGetTransportTarget(sender, out var target))
            {
                if (target == PlaybackTransportFocusTarget.Source && OfferRenewal(target)) return;
                ShowOverlay(true, false, target);
            }
        }

        private void SeekBack_OnClick(object sender, RoutedEventArgs e)
        {
            QueueSkip(-1);
        }

        private void SeekForward_OnClick(object sender, RoutedEventArgs e)
        {
            QueueSkip(1);
        }

        private void Info_OnClick(object sender, RoutedEventArgs e)
        {
            ToggleInfoPanel();
        }

        private void ToggleInfoPanel()
        {
            ShowOverlay(true, _moreVisible);
            _infoVisible = !_infoVisible;
            InfoPanel.Visibility = _infoVisible ? Visibility.Visible : Visibility.Collapsed;
            if (_infoVisible)
            {
                UpdateInfo();
            }

            FocusMoreDrawerTarget(PlaybackMoreDrawerFocusTarget.Info);
        }

        private void StreamUrlBox_OnTextChanged(object sender, TextChangedEventArgs e)
        {
            UpdateControlStates();
        }

        private async void StreamUrlBox_OnKeyDown(object sender, KeyRoutedEventArgs e)
        {
            var input = e.Key == VirtualKey.Enter
                ? ManualDirectStreamInput.Accept
                : ManualDirectStreamInput.Other;
            if (!ManualDirectStreamInputPolicy.ShouldStartFromTextBox(input, ManualStartButton.IsEnabled))
            {
                return;
            }

            e.Handled = true;
            await StartManualPlaybackAsync();
        }

        private void QueueManualDirectStreamInitialFocus(ManualDirectStreamInitialFocusTarget target)
        {
            _pendingManualDirectStreamFocusTarget = target;
            _pendingManualDirectStreamFocusAttempts = 0;
            _ = Dispatcher.RunAsync(CoreDispatcherPriority.Low, ApplyPendingManualDirectStreamInitialFocus);
        }

        private void ApplyPendingManualDirectStreamInitialFocus()
        {
            if (!_pendingManualDirectStreamFocusTarget.HasValue)
            {
                return;
            }

            var target = _pendingManualDirectStreamFocusTarget.Value;
            if (!_manualDirectStreamPageLoaded)
            {
                PlaybackDiagnosticsLog.WriteLine(
                    "ManualDirectStream initial focus target=" + target +
                    " deferred pageLoaded=False");
                return;
            }

            var applied = FocusManualDirectStreamTarget(target);
            PlaybackDiagnosticsLog.WriteLine(
                "ManualDirectStream initial focus target=" + target +
                " applied=" + applied +
                " attempt=" + _pendingManualDirectStreamFocusAttempts);
            if (!ManualDirectStreamInputPolicy.ShouldKeepInitialFocusPending(
                applied,
                _manualDirectStreamPageLoaded,
                _pendingManualDirectStreamFocusAttempts,
                maxAttempts: 5))
            {
                _pendingManualDirectStreamFocusTarget = null;
                return;
            }

            _pendingManualDirectStreamFocusAttempts++;
            _ = Dispatcher.RunAsync(CoreDispatcherPriority.Low, ApplyPendingManualDirectStreamInitialFocus);
        }

        private bool FocusManualDirectStreamTarget(ManualDirectStreamInitialFocusTarget target)
        {
            Control control = target == ManualDirectStreamInitialFocusTarget.StartButton
                ? ManualStartButton
                : StreamUrlBox;
            return control.Focus(FocusState.Keyboard) ||
                control.Focus(FocusState.Programmatic);
        }

        private void ProgressSlider_OnValueChanged(object sender, RangeBaseValueChangedEventArgs e)
        {
            if (_updatingProgressSlider || _moreVisible || !_overlayVisible ||
                !ProgressSlider.IsEnabled ||
                !IsPlaybackSeekable())
            {
                return;
            }

            if (!OnTimeline) FocusTransportTarget(PlaybackTransportFocusTarget.Timeline);
            if (!OnTimeline) return;
            _seekGesture.MoveTo(TimeSpan.FromSeconds(Math.Max(0, e.NewValue)).Ticks,
                _seekingTo ?? GetCurrentPositionTicks(), _durationTicks, Environment.TickCount64);
            RefreshScrub();
        }

        private void More_OnClick(object sender, RoutedEventArgs e)
        {
            if (_moreVisible)
            {
                CloseMoreDrawer();
                return;
            }

            ShowOverlay(true);
        }

        private bool OnTimeline => _transportNavigation.Current == PlaybackTransportFocusTarget.Timeline;

        private void SetTransportTarget(PlaybackTransportFocusTarget? target)
        {
            if (target != PlaybackTransportFocusTarget.Timeline) _progressPointer = null;
            if (OnTimeline && target != PlaybackTransportFocusTarget.Timeline && _seekGesture.HasPendingTarget)
            {
                CancelScrub();
                UpdateProgressSlider();
            }
            _transportNavigation.Focus(target);
            UpdateTransportFocusVisuals(target);
        }

        private void TransportControl_OnGotFocus(object sender, RoutedEventArgs e)
        {
            if (_overlayVisible && !_moreVisible && TryGetTransportTarget(sender, out var target))
            {
                SetTransportTarget(target);
                _overlayIdle.Restart();
            }
        }

        private void TransportControl_OnLostFocus(object sender, RoutedEventArgs e)
        {
            _ = Dispatcher.RunAsync(CoreDispatcherPriority.Normal, () =>
            {
                if (_overlayVisible && !_moreVisible && !TryGetTransportTarget(FocusManager.GetFocusedElement(), out _))
                    UpdateTransportFocusVisuals(null);
            });
        }

        private async void PlaybackPage_OnCoreWindowKeyDown(CoreWindow sender, Windows.UI.Core.KeyEventArgs args)
        {
            if (_moreVisible && IsAnyMoreDrawerComboBoxOpen()) return;
            if (IsGamepadVirtualKey(args.VirtualKey))
            {
                args.Handled = true;
                return;
            }

            if (_routeMenuOpen && IsRouteMenuKey(args.VirtualKey))
            {
                args.Handled = true;
                var menuPhase = args.KeyStatus.WasKeyDown ? InputPhase.Repeated : InputPhase.Pressed;
                await HandleGamepadInputAsync(args.VirtualKey, menuPhase);
                return;
            }

            if (args.KeyStatus.WasKeyDown && (args.VirtualKey is VirtualKey.Escape or VirtualKey.GoBack))
            {
                args.Handled = true;
                return;
            }

            if (args.KeyStatus.WasKeyDown && (args.VirtualKey == VirtualKey.Space || args.VirtualKey == VirtualKey.Enter || args.VirtualKey == VirtualKey.X)
                && !IsAnyMoreDrawerComboBoxOpen() && !ReferenceEquals(FocusManager.GetFocusedElement(), StreamUrlBox))
            {
                args.Handled = true;
                return;
            }

            if (ShouldIgnoreMoreDrawerComboBoxDirectionalReplay(args.VirtualKey))
            {
                args.Handled = true;
                return;
            }

            if (args.Handled && !ShouldProcessHandledPlaybackKey(args.VirtualKey))
            {
                return;
            }

            var phase = args.KeyStatus.WasKeyDown ? InputPhase.Repeated : InputPhase.Pressed;
            args.Handled = await HandlePlaybackKeyAsync(args.VirtualKey, IsPreviewModifierDown(sender), phase) || args.Handled;
        }

        private async void PlaybackPage_OnCoreWindowKeyUp(CoreWindow sender, Windows.UI.Core.KeyEventArgs args)
        {
            if (args.VirtualKey is VirtualKey.Left or VirtualKey.Right)
            {
                args.Handled = await HandlePlaybackKeyAsync(args.VirtualKey, false, InputPhase.Released) || args.Handled;
            }
        }

        private void PlaybackPage_OnGamepadInput(InputEnvelope input)
        {
            var key = TryMapGamepadInput(input);
            if (!key.HasValue)
            {
                return;
            }

            _ = HandleGamepadInputAsync(key.Value, input.Phase);
        }

        private async Task HandleGamepadInputAsync(VirtualKey key, InputPhase phase)
        {
            try
            {
                await HandlePlaybackKeyAsync(key, false, phase);
            }
            catch (Exception error)
            {
                PlaybackDiagnosticsLog.WriteLine(
                    "Playback input consumer exception " + error.GetType().FullName);
            }
        }

        private static VirtualKey? TryMapGamepadInput(InputEnvelope input)
        {
            switch (input.Command)
            {
                case InputCommand.Accept:
                    return VirtualKey.GamepadA;
                case InputCommand.Back:
                    return VirtualKey.GamepadB;
                case InputCommand.LeftShoulder:
                    return VirtualKey.GamepadLeftShoulder;
                case InputCommand.RightShoulder:
                    return VirtualKey.GamepadRightShoulder;
                case InputCommand.Details: // Physical X is contextual to the active page.
                    return VirtualKey.GamepadX;
                case InputCommand.Menu:
                    return VirtualKey.GamepadMenu;
                case InputCommand.MoveLeft:
                    return VirtualKey.GamepadDPadLeft;
                case InputCommand.MoveRight:
                    return VirtualKey.GamepadDPadRight;
                case InputCommand.MoveUp:
                    return VirtualKey.GamepadDPadUp;
                case InputCommand.MoveDown:
                    return VirtualKey.GamepadDPadDown;
                default:
                    return null;
            }
        }

        private static bool IsGamepadVirtualKey(VirtualKey key)
        {
            switch (key)
            {
                case VirtualKey.GamepadA:
                case VirtualKey.GamepadB:
                case VirtualKey.GamepadX:
                case VirtualKey.GamepadY:
                case VirtualKey.GamepadRightShoulder:
                case VirtualKey.GamepadLeftShoulder:
                case VirtualKey.GamepadLeftTrigger:
                case VirtualKey.GamepadRightTrigger:
                case VirtualKey.GamepadDPadUp:
                case VirtualKey.GamepadDPadDown:
                case VirtualKey.GamepadDPadLeft:
                case VirtualKey.GamepadDPadRight:
                case VirtualKey.GamepadMenu:
                case VirtualKey.GamepadView:
                case VirtualKey.GamepadLeftThumbstickButton:
                case VirtualKey.GamepadRightThumbstickButton:
                case VirtualKey.GamepadLeftThumbstickUp:
                case VirtualKey.GamepadLeftThumbstickDown:
                case VirtualKey.GamepadLeftThumbstickRight:
                case VirtualKey.GamepadLeftThumbstickLeft:
                case VirtualKey.GamepadRightThumbstickUp:
                case VirtualKey.GamepadRightThumbstickDown:
                case VirtualKey.GamepadRightThumbstickRight:
                case VirtualKey.GamepadRightThumbstickLeft:
                    return true;
                default:
                    return false;
            }
        }

        private void ScrubFeedbackTimer_OnTick(object? sender, object e)
        {
            _scrubFeedbackTimer.Stop();
            ScrubHint.Visibility = Visibility.Collapsed;
        }

        private void ShowScrubFeedback(long ticks, bool pending)
        {
            if (_overlayVisible) return;
            _scrubFeedbackTimer.Stop();
            ScrubTime.Text = FormatPosition(TimeSpan.FromTicks(ticks));
            ScrubTrack.Visibility = ScrubDuration.Visibility = _durationTicks > 0 ? Visibility.Visible : Visibility.Collapsed;
            if (_durationTicks > 0)
            {
                ScrubDuration.Text = FormatPosition(TimeSpan.FromTicks(_durationTicks));
                var fraction = Math.Clamp((double)ticks / _durationTicks, 0, 1);
                ScrubElapsed.Width = new GridLength(fraction, GridUnitType.Star);
                ScrubRemaining.Width = new GridLength(1 - fraction, GridUnitType.Star);
            }
            ScrubHint.Visibility = Visibility.Visible;
            if (!pending) _scrubFeedbackTimer.Start();
        }

        private void CancelScrub()
        {
            _seekTimer.Stop();
            _seekGesture.Cancel();
            SeekPreviewBlock.Visibility = Visibility.Collapsed;
            _scrubFeedbackTimer.Stop();
            ScrubHint.Visibility = Visibility.Collapsed;
        }

        private void QueueSkip(int direction)
        {
            if (!IsPlaybackSeekable() || _seekGesture.IsPreviewing) return;
            _seekGesture.Tap(direction, Environment.TickCount64, _seekingTo ?? GetCurrentPositionTicks(), _durationTicks);
            RefreshScrub();
        }

        private void ScheduleSeekTick()
        {
            // Never let input repeats restart a running hold preview.
            var delay = _seekGesture.NextWakeDelayMs(Environment.TickCount64);
            if (_seekGesture.IsHeld && _seekTimer.IsEnabled &&
                _seekTimer.Interval.TotalMilliseconds == delay) return;
            _seekTimer.Stop();
            if (delay == null) return;
            _seekTimer.Interval = TimeSpan.FromMilliseconds(delay.Value);
            _seekTimer.Start();
        }

        private void RefreshScrub()
        {
            ScheduleSeekTick();
            if (_overlayVisible && _seekGesture.IsPreviewing) UpdateSeekPreviewBlock();
            else SeekPreviewBlock.Visibility = Visibility.Collapsed;
            if (_overlayVisible)
            {
                _overlayIdle.Restart();
                UpdateProgressSlider();
            }
            else if (_seekGesture.HasPendingTarget)
                ShowScrubFeedback(_seekGesture.TargetTicks, pending: true);
            else if (_seekingTo is long target)
                ShowScrubFeedback(target, pending: true);
            else
                ScrubHint.Visibility = Visibility.Collapsed;
        }

        private async void SeekTimer_OnTick(object? sender, object e)
        {
            if (!_seekGesture.IsHeld) _seekTimer.Stop();
            if (_progressPointer.HasValue)
            {
                ScheduleSeekTick();
                return;
            }
            if (_seekGesture.IsHeld)
            {
                _seekGesture.Advance(Environment.TickCount64, _durationTicks);
                RefreshScrub();
                return;
            }
            await TryCommitSeekAsync();
        }

        private async Task TryCommitSeekAsync()
        {
            if (!_keyHandlerAttached || !IsPlaybackSeekable())
            {
                CancelScrub();
                return;
            }
            var now = Environment.TickCount64;
            var decision = _seekGesture.TakeDue(now, _playback.Busy);
            if (decision.Kind != SeekPreviewDecisionKind.Commit)
            {
                ScheduleSeekTick();
                return;
            }
            _seekTimer.Stop();
            _seekingTo = decision.PositionTicks;
            UpdatePlaybackBadge();
            try
            {
                await RunPlaybackCommandAsync(() => CommitSeekPreviewAsync(decision.PositionTicks, now));
            }
            finally
            {
                _seekingTo = null;
                if (_keyHandlerAttached)
                {
                    UpdatePlaybackBadge();
                    if (_seekGesture.HasPendingTarget) RefreshScrub();
                    else if (IsPlaybackSeekable()) ShowScrubFeedback(decision.PositionTicks, pending: false);
                }
            }
        }

        private async Task ConfirmSeekAsync(long target)
        {
            _seekGesture.Confirm(target);
            RefreshScrub();
            await TryCommitSeekAsync();
        }

        private async Task<bool> HandlePlaybackKeyAsync(VirtualKey key, bool previewModifierDown, InputPhase phase)
        {
            if (_routeMenuOpen)
            {
                await HandleRouteMenuKeyAsync(key, phase);
                return true;
            }
            if ((_retryAvailable || _retrying) && !_moreVisible &&
                key is VirtualKey.GamepadB or VirtualKey.Escape or VirtualKey.GoBack)
            {
                if (phase == InputPhase.Pressed) await StopAndReturnAsync();
                return true;
            }
            // While reconnecting the fallback focus may be Stop. A second confirm must not exit.
            if (_retrying && !_openingInteraction && !_moreVisible &&
                _transportNavigation.Current != PlaybackTransportFocusTarget.Route &&
                key is VirtualKey.GamepadA or VirtualKey.Enter or VirtualKey.Space) return true;
            if (_opening != null && phase == InputPhase.Pressed) _openingInteraction = true;
            if (!PlaybackOverlayInputPolicy.CanHandlePageInput(_moreVisible, IsAnyMoreDrawerComboBoxOpen()))
                return false;
            if (key is VirtualKey.GamepadX or VirtualKey.X)
            {
                if (ReferenceEquals(FocusManager.GetFocusedElement(), StreamUrlBox)) return false;
                if (phase == InputPhase.Pressed)
                    await ApplyOverlayInputActionAsync(PlaybackOverlayInputPolicy.Decide(
                        PlaybackOverlayShortcut.ToggleControls, _seekGesture.IsPreviewing, _moreVisible, _overlayVisible));
                return true;
            }
            if (!_moreVisible && !ReferenceEquals(FocusManager.GetFocusedElement(), StreamUrlBox))
            {
                if (key is VirtualKey.GamepadLeftShoulder or VirtualKey.GamepadRightShoulder)
                {
                    HandleSeek(key == VirtualKey.GamepadLeftShoulder ? -1 : 1, phase, SeekProfile.Fast);
                    return true;
                }
                if ((!_overlayVisible || (_seekGesture.IsPreviewing && !OnTimeline)) &&
                    TryMapTransportFocusDirection(key) is { } direction)
                {
                    HandleSeek(direction == PlaybackTransportFocusDirection.Left ? -1 : 1, phase,
                        SeekProfile.Standard, previewModifierDown);
                    return true;
                }
                if (phase == InputPhase.Pressed && _seekGesture.HasPendingTarget)
                {
                    if (key is VirtualKey.GamepadA or VirtualKey.Enter or VirtualKey.Space)
                    {
                        await ConfirmSeekAsync(_seekGesture.TargetTicks);
                        return true;
                    }
                    if (key is VirtualKey.GamepadB or VirtualKey.Escape or VirtualKey.GoBack)
                    {
                        CancelScrub();
                        UpdateProgressSlider();
                        return true;
                    }
                }
            }

            if (phase == InputPhase.Released)
            {
                if (!OwnsTransportDirection(key) || TryMapTransportFocusDirection(key) is not { } released)
                    return false;
                if (OnTimeline) HandleSeek(released == PlaybackTransportFocusDirection.Left ? -1 : 1,
                    phase, SeekProfile.Standard);
                _transportNavigation.RouteHorizontal(released, phase);
                return true;
            }

            if (TryHandleMoreDrawerDirectionalKey(key))
            {
                return true;
            }

            if (OwnsTransportDirection(key))
            {
                if (TryMapTransportFocusDirection(key) is { } horizontal)
                {
                    HandleTransportHorizontalKey(horizontal, previewModifierDown, phase);
                }
                else if (phase == InputPhase.Pressed)
                {
                    var up = key is VirtualKey.Up or VirtualKey.GamepadDPadUp or VirtualKey.GamepadLeftThumbstickUp;
                    FocusTransportTarget(_transportNavigation.VerticalTarget(up,
                        ProgressSlider.IsEnabled, GetDefaultTransportFocusTarget()));
                }
                _overlayIdle.Restart();
                return true;
            }

            if (ShouldActivateTransportControl(key))
            {
                await ActivateFocusedTransportControlAsync();
                return true;
            }

            if (ShouldLetFocusedControlHandleKey(key))
            {
                return false;
            }

            var shortcut = TryMapPlaybackShortcut(key);
            if (shortcut.HasValue)
            {
                var action = PlaybackOverlayInputPolicy.Decide(
                    shortcut.Value,
                    _seekGesture.IsPreviewing,
                    _moreVisible,
                    _overlayVisible,
                    ShouldBackExitPlaybackPage());
                if (action == PlaybackOverlayInputAction.None)
                {
                    return false;
                }

                await ApplyOverlayInputActionAsync(action);
                return true;
            }

            return false;
        }

        private static bool IsPreviewModifierDown(CoreWindow coreWindow)
        {
            return (coreWindow.GetKeyState(VirtualKey.Shift) & CoreVirtualKeyStates.Down) == CoreVirtualKeyStates.Down;
        }

        private bool OwnsTransportDirection(VirtualKey key) =>
            _overlayVisible && !_moreVisible &&
            (TryMapTransportFocusDirection(key).HasValue || TryMapPlaybackShortcut(key) == PlaybackOverlayShortcut.Reveal) &&
            !ReferenceEquals(FocusManager.GetFocusedElement(), StreamUrlBox);
        private void HandleSeek(int direction, InputPhase phase, SeekProfile profile, bool previewOnly = false)
        {
            if (_suspended || _leaving || !IsPlaybackSeekable() || _progressPointer.HasValue) return;
            _seekGesture.Handle(direction, phase, Environment.TickCount64,
                _seekingTo ?? GetCurrentPositionTicks(), _durationTicks, previewOnly, profile);
            RefreshScrub();
        }

        private void HandleTransportHorizontalKey(PlaybackTransportFocusDirection direction, bool shiftDown, InputPhase phase)
        {
            if (shiftDown && phase == InputPhase.Pressed && ProgressSlider.IsEnabled &&
                PlaybackSeekPreviewKeyboardPolicy.Decide(
                    direction == PlaybackTransportFocusDirection.Left ? PlaybackDirectionalInput.Left : PlaybackDirectionalInput.Right,
                    shiftDown, _playbackPreferences.IsThumbstickSeekPreviewEnabled(), _moreVisible) != PlaybackSeekPreviewKeyboardAction.None)
            {
                FocusTransportTarget(PlaybackTransportFocusTarget.Timeline);
            }

            if (!_transportNavigation.Current.HasValue)
                FocusTransportTarget(GetDefaultTransportFocusTarget());
            var action = _transportNavigation.RouteHorizontal(direction, phase);
            if (action == PlaybackHorizontalAction.Consume) return;
            if (action == PlaybackHorizontalAction.Seek)
            {
                HandleSeek(direction == PlaybackTransportFocusDirection.Left ? -1 : 1,
                    phase, SeekProfile.Standard, shiftDown);
                return;
            }

            var currentTarget = _transportNavigation.Current;
            var nextTarget = currentTarget.HasValue
                ? PlaybackTransportFocusPolicy.Move(
                    currentTarget.Value,
                    direction,
                    PauseButton.IsEnabled,
                    ResumeButton.IsEnabled,
                    SeekBackButton.IsEnabled,
                    SeekForwardButton.IsEnabled,
                    MoreButton.IsEnabled,
                    StopButton.IsEnabled,
                    SourceButton.IsEnabled,
                    AudioButton.IsEnabled,
                    SubtitleButton.IsEnabled, RouteButton.IsEnabled, RetryButton.IsEnabled)
                : GetDefaultTransportFocusTarget();

            FocusTransportTarget(nextTarget);
            _overlayIdle.Restart();
        }

        private bool ShouldActivateTransportControl(VirtualKey key)
        {
            if (!_overlayVisible ||
                _moreVisible ||
                _seekGesture.IsPreviewing)
            {
                return false;
            }

            switch (key)
            {
                case VirtualKey.Enter:
                case VirtualKey.Space:
                case VirtualKey.GamepadA:
                    return true;

                default:
                    return false;
            }
        }

        private static PlaybackTransportFocusDirection? TryMapTransportFocusDirection(VirtualKey key)
        {
            switch (key)
            {
                case VirtualKey.Left:
                case VirtualKey.GamepadDPadLeft:
                case VirtualKey.GamepadLeftThumbstickLeft:
                    return PlaybackTransportFocusDirection.Left;

                case VirtualKey.Right:
                case VirtualKey.GamepadDPadRight:
                case VirtualKey.GamepadLeftThumbstickRight:
                    return PlaybackTransportFocusDirection.Right;

                default:
                    return null;
            }
        }

        private bool TryHandleMoreDrawerDirectionalKey(VirtualKey key)
        {
            if (!ShouldProcessMoreDrawerDirectionalKey(key))
            {
                return false;
            }

            var direction = TryMapMoreDrawerFocusDirection(key);
            if (!direction.HasValue)
            {
                return false;
            }

            var currentTarget = GetFocusedMoreDrawerTarget();
            var nextTarget = currentTarget.HasValue
                ? PlaybackMoreDrawerFocusPolicy.Move(
                    currentTarget.Value,
                    direction.Value,
                    SourceBox.IsEnabled,
                    AudioStreamBox.IsEnabled,
                    SubtitleStreamBox.IsEnabled,
                    SubtitleEncodingBox.IsEnabled)
                : PlaybackMoreDrawerFocusPolicy.GetDefaultTarget(
                    SourceBox.IsEnabled,
                    AudioStreamBox.IsEnabled,
                    SubtitleStreamBox.IsEnabled);

            FocusMoreDrawerTarget(nextTarget);
            return true;
        }

        private void MoreDrawerComboBox_OnProcessKeyboardAccelerators(UIElement sender, ProcessKeyboardAcceleratorEventArgs e)
        {
            if (IsGamepadVirtualKey(e.Key) && ShouldProcessMoreDrawerDirectionalKey(e.Key))
            {
                e.Handled = true;
                return;
            }

            if (!(sender is ComboBox comboBox))
            {
                return;
            }

            if (!PlaybackOverlayInputPolicy.ShouldRouteMoreDrawerComboBoxDirectionalInput(
                _moreVisible,
                _seekGesture.IsPreviewing,
                comboBox.IsDropDownOpen,
                TryMapMoreDrawerFocusDirection(e.Key).HasValue))
            {
                return;
            }

            if (TryHandleMoreDrawerDirectionalKey(e.Key))
            {
                _handledMoreDrawerComboBoxDirectionalKey = e.Key;
                _handledMoreDrawerComboBoxDirectionalKeyAt = DateTimeOffset.UtcNow;
                e.Handled = true;
            }
        }

        private bool ShouldIgnoreMoreDrawerComboBoxDirectionalReplay(VirtualKey key)
        {
            if (!_handledMoreDrawerComboBoxDirectionalKey.HasValue)
            {
                return false;
            }

            var shouldIgnore =
                _handledMoreDrawerComboBoxDirectionalKey.Value == key &&
                DateTimeOffset.UtcNow - _handledMoreDrawerComboBoxDirectionalKeyAt < TimeSpan.FromMilliseconds(500);
            _handledMoreDrawerComboBoxDirectionalKey = null;
            return shouldIgnore;
        }

        private bool ShouldProcessHandledPlaybackKey(VirtualKey key)
        {
            if (OwnsTransportDirection(key) || ShouldProcessMoreDrawerDirectionalKey(key) ||
                (OnTimeline && TryMapPlaybackShortcut(key) == PlaybackOverlayShortcut.Cancel))
            {
                return true;
            }

            var shortcut = TryMapPlaybackShortcut(key);
            return shortcut.HasValue &&
                PlaybackOverlayInputPolicy.ShouldRouteHandledShortcutInput(
                    shortcut.Value,
                    _seekGesture.IsPreviewing,
                    _moreVisible,
                    IsAnyMoreDrawerComboBoxOpen(),
                    _overlayVisible);
        }

        private bool ShouldProcessMoreDrawerDirectionalKey(VirtualKey key)
        {
            return _moreVisible &&
                !IsAnyMoreDrawerComboBoxOpen() &&
                TryMapMoreDrawerFocusDirection(key).HasValue;
        }

        private static PlaybackMoreDrawerFocusDirection? TryMapMoreDrawerFocusDirection(VirtualKey key)
        {
            switch (key)
            {
                case VirtualKey.Down:
                case VirtualKey.GamepadDPadDown:
                case VirtualKey.GamepadLeftThumbstickDown:
                    return PlaybackMoreDrawerFocusDirection.Down;

                case VirtualKey.Up:
                case VirtualKey.GamepadDPadUp:
                case VirtualKey.GamepadLeftThumbstickUp:
                    return PlaybackMoreDrawerFocusDirection.Up;

                default:
                    return null;
            }
        }

        private bool ShouldLetFocusedControlHandleKey(VirtualKey key)
        {
            if (!PlaybackOverlayInputPolicy.ShouldRouteFocusedControlInput(_moreVisible, _seekGesture.IsPreviewing))
            {
                return false;
            }

            switch (key)
            {
                case VirtualKey.GamepadDPadLeft:
                case VirtualKey.GamepadDPadRight:
                case VirtualKey.GamepadDPadUp:
                case VirtualKey.GamepadDPadDown:
                case VirtualKey.GamepadLeftThumbstickLeft:
                case VirtualKey.GamepadLeftThumbstickRight:
                case VirtualKey.GamepadLeftThumbstickUp:
                case VirtualKey.GamepadLeftThumbstickDown:
                    return true;

                default:
                    return false;
            }
        }

        private async void Page_OnPointerPressed(object sender, PointerRoutedEventArgs e)
        {
            if (_routeMenuOpen) return;
            if (_moreVisible && !IsAnyMoreDrawerComboBoxOpen())
            {
                var point = e.GetCurrentPoint(MoreDrawer).Position;
                if (point.X < 0 || point.Y < 0 || point.X > MoreDrawer.ActualWidth || point.Y > MoreDrawer.ActualHeight)
                {
                    CloseMoreDrawer();
                    e.Handled = true;
                    return;
                }
            }

            var action = PlaybackOverlayInputPolicy.Decide(
                PlaybackOverlayShortcut.Pointer,
                _seekGesture.IsPreviewing,
                _moreVisible,
                _overlayVisible,
                ShouldBackExitPlaybackPage());
            if (action == PlaybackOverlayInputAction.None)
            {
                _overlayIdle.Restart();
                return;
            }

            await ApplyOverlayInputActionAsync(action);
        }

        private static PlaybackOverlayShortcut? TryMapPlaybackShortcut(VirtualKey key)
        {
            switch (key)
            {
                case VirtualKey.GamepadA:
                case VirtualKey.Enter:
                case VirtualKey.Space:
                    return PlaybackOverlayShortcut.Accept;

                case VirtualKey.GamepadDPadUp:
                case VirtualKey.GamepadDPadDown:
                case VirtualKey.GamepadLeftThumbstickUp:
                case VirtualKey.GamepadLeftThumbstickDown:
                case VirtualKey.Up:
                case VirtualKey.Down:
                    return PlaybackOverlayShortcut.Reveal;

                case VirtualKey.GamepadDPadLeft:
                case VirtualKey.Left:
                    return PlaybackOverlayShortcut.SkipBack;

                case VirtualKey.GamepadDPadRight:
                case VirtualKey.Right:
                    return PlaybackOverlayShortcut.SkipForward;

                case VirtualKey.GamepadB:
                case VirtualKey.Escape:
                case VirtualKey.GoBack:
                    return PlaybackOverlayShortcut.Cancel;

                case VirtualKey.GamepadMenu:
                case VirtualKey.M:
                    return PlaybackOverlayShortcut.More;

                default:
                    return null;
            }
        }

        private bool ShouldBackExitPlaybackPage()
        {
            return PlaybackPageExitPolicy.ShouldBackExit(_orchestrator.State);
        }

        private async Task ApplyOverlayInputActionAsync(PlaybackOverlayInputAction action)
        {
            switch (action)
            {
                case PlaybackOverlayInputAction.TogglePlayback:
                    if (_retryAvailable)
                    {
                        await RetryPlaybackAsync();
                    }
                    else if (ResumeButton.IsEnabled)
                    {
                        await RunPlaybackCommandAsync(ResumePlaybackAsync);
                    }
                    else if (PauseButton.IsEnabled)
                    {
                        await RunPlaybackCommandAsync(PausePlaybackAsync);
                    }
                    else
                    {
                        ShowOverlay();
                    }
                    return;

                case PlaybackOverlayInputAction.SkipBack:
                case PlaybackOverlayInputAction.SkipForward:
                    QueueSkip(action == PlaybackOverlayInputAction.SkipBack ? -1 : 1);
                    return;

                case PlaybackOverlayInputAction.ShowOverlay:
                    ShowOverlay();
                    return;

                case PlaybackOverlayInputAction.ShowMore:
                    ShowOverlay(true);
                    return;

                case PlaybackOverlayInputAction.CloseMore:
                    CloseMoreDrawer();
                    return;

                case PlaybackOverlayInputAction.HideOverlay:
                    HideOverlay();
                    return;

                case PlaybackOverlayInputAction.GoBack:
                    if (Frame != null && Frame.CanGoBack)
                    {
                        Frame.GoBack();
                    }

                    return;

                case PlaybackOverlayInputAction.ConfirmSeekPreview:
                    await ConfirmSeekAsync(_seekGesture.TargetTicks);
                    return;

                case PlaybackOverlayInputAction.CancelSeekPreview:
                    CancelScrub();
                    UpdateProgressSlider();
                    return;

                case PlaybackOverlayInputAction.ActivateDrawerControl:
                    TryActivateFocusedMoreControl();
                    return;

                case PlaybackOverlayInputAction.ActivateFocusedControl:
                    await ActivateFocusedTransportControlAsync();
                    return;
            }
        }

        private bool TryActivateFocusedMoreControl()
        {
            if (!_moreVisible)
            {
                return false;
            }

            var focusedTarget = GetFocusedMoreDrawerTarget();
            if (focusedTarget == PlaybackMoreDrawerFocusTarget.Source)
            {
                SourceBox.IsDropDownOpen = true;
                return true;
            }

            if (focusedTarget == PlaybackMoreDrawerFocusTarget.Audio)
            {
                AudioStreamBox.IsDropDownOpen = true;
                return true;
            }

            if (focusedTarget == PlaybackMoreDrawerFocusTarget.Subtitles)
            {
                SubtitleStreamBox.IsDropDownOpen = true;
                return true;
            }

            if (focusedTarget == PlaybackMoreDrawerFocusTarget.SubtitleEncoding)
            {
                SubtitleEncodingBox.IsDropDownOpen = true;
                return true;
            }

            if (focusedTarget == PlaybackMoreDrawerFocusTarget.Info)
            {
                ToggleInfoPanel();
                return true;
            }

            return false;
        }

        private async void Orchestrator_OnStateChanged(object? sender, PlaybackStateChangedEventArgs args)
        {
            // An endpoint handoff owns its tentative open and any rollback.
            if (_replacingRoute || _playback.OpenToken.IsCancellationRequested) return;
            var generation = _playback.Generation;
            await Dispatcher.RunAsync(CoreDispatcherPriority.Normal, () =>
            {
                if (_leaving || _replacingRoute || _playback.OpenToken.IsCancellationRequested || generation != _playback.Generation) return;
                if (args.PositionTicks.HasValue)
                {
                    _playback.Observe(args.PositionTicks.Value);
                }

                if (args.State == CorePlaybackState.Failed || args.State == CorePlaybackState.Stopped)
                {
                    CancelScrub();
                    _progressTimer.Stop();
                }

                if (args.State == CorePlaybackState.Failed)
                {
                    _lastPlaybackFailureMessage = args.Message ?? "";
                }

                var shouldReportStopped = args.State == CorePlaybackState.Stopped;
                _hasPlaybackContext = args.State != CorePlaybackState.Failed &&
                    args.State != CorePlaybackState.Stopped &&
                    (_hasPlaybackContext || args.State == CorePlaybackState.Opening);

                UpdateStatus(args.State, args.Message ?? "");
                UpdateProgressSlider();
                UpdateControlStates();
                UpdateStreamControlStates();
                KeepOverlayVisibleIfPinned();
                if (_infoVisible)
                {
                    UpdateInfo();
                }

                if (shouldReportStopped)
                {
                    _playback.Terminal(args.Message == "Playback ended.");
                }
            });
        }

        private async void PlaybackPage_OnUnloaded(object sender, RoutedEventArgs e)
        {
            SessionRecovery.Shared.Expired -= OnSessionExpired;
            if (!_playback.BeginTeardown()) return;
            _nativeSurfaceReadySource.TrySetCanceled();
            DetachPlaybackInput();
            DetachPlaybackKeyHandler();
            _seekTimer.Tick -= SeekTimer_OnTick;
            _pauseFlashTimer.Stop();
            _pauseFlashTimer.Tick -= PauseFlashTimer_OnTick;
            CancelScrub();
            await PlaybackDiagnosticsLog.WriteLineAsync("Playback page unloaded begin");
            _orchestrator.StateChanged -= Orchestrator_OnStateChanged;
            _progressTimer.Stop();
            _progressTimer.Tick -= ProgressTimer_OnTick;
            _timelineTimer.Stop();
            _timelineTimer.Tick -= TimelineTimer_OnTick;
            _overlayIdle.Reset();
            _scrubFeedbackTimer.Stop();
            _scrubFeedbackTimer.Tick -= ScrubFeedbackTimer_OnTick;
            PlaybackSessionRequest? stoppedRequest = null;
            try
            {
                if (_playback.OpenToken.CanBeCanceled) await _playback.CommandFinished;
                try { stoppedRequest = _playback.CreateStoppedSessionRequest(); }
                catch (Exception ex) { PlaybackDiagnosticsLog.WriteLine("Stop snapshot failed " + ex.GetType().Name); }
                await PlaybackDiagnosticsLog.WriteLineAsync("Playback page unloaded stop begin");
                await _orchestrator.StopAsync();
                await PlaybackDiagnosticsLog.WriteLineAsync("Playback page unloaded stop end");
            }
            catch (Exception ex)
            {
                await PlaybackDiagnosticsLog.WriteLineAsync(
                    "Playback page unloaded exception " + ex.GetType().FullName + " " + ex.Message);
            }
            finally
            {
                try
                {
                    try
                    {
                        if (stoppedRequest != null) _playback.QueuePlaybackStop(stoppedRequest);
                    }
                    finally { _disposableBackend?.Dispose(); }
                    await PlaybackDiagnosticsLog.WriteLineAsync("Playback page unloaded end");
                }
                finally
                {
                    _previousReports = StopReport = _reports.FinishAsync(_httpClient);
                    TeardownCompleted?.Invoke(this, EventArgs.Empty);
                }
            }
        }

        private async void SourceBox_OnSelectionChanged(object sender, SelectionChangedEventArgs e)
        {
            if (_updatingStreamControls)
            {
                return;
            }

            var option = SourceBox.SelectedItem as SourceOption;
            if (option == null)
            {
                return;
            }

            // The popup can still contain preview rows while PlaybackInfo has
            // already replaced the menu. Do not disturb the active graph.
            var choices = MenuDescriptor is { } menu
                ? PlaybackOrchestrator.SelectableSources(menu.AvailableSources) : _recoverySources;
            if (!choices.Any(source => source.Id == option.Id))
            {
                SourceBox.IsDropDownOpen = false;
                UpdateStreamControls();
                StatusBlock.Text = AppLanguage.Text("片源列表已更新，请重新选择。", "Versions changed. Select a version again.");
                StatusBlock.Visibility = Visibility.Visible;
                return;
            }
            if (OfferRenewal(PlaybackTransportFocusTarget.Source))
            {
                UpdateStreamControls();
                return;
            }
            if (_opening != null)
            {
                _openingInteraction = true;
                _opening.SelectSource(option.Id);
                UpdateStreamControls();
                UpdateTrackSummary();
                return;
            }
            if (_retryAvailable)
            {
                await RetryPlaybackAsync(option.Id);
                return;
            }
            await RunPlaybackCommandAsync(() => SwitchSourceAsync(option.Id), opening: true);
        }

        private async void AudioStreamBox_OnSelectionChanged(object sender, SelectionChangedEventArgs e)
        {
            if (_updatingStreamControls)
            {
                return;
            }

            var option = AudioStreamBox.SelectedItem as StreamOption;
            if (option == null)
            {
                return;
            }

            if (_opening != null)
            {
                _openingInteraction = true;
                _opening.SelectTrack(_menuSource, EmbyStreamKind.Audio, option.StreamIndex);
                if (_opening.Menu is { } menu) _playback.RememberSelection(menu);
                UpdateTrackSummary();
                return;
            }
            await RunPlaybackCommandAsync(async () =>
            {
                await _orchestrator.SwitchAudioStreamAsync(option.StreamIndex);
                _playback.ReportProgress(PlaybackProgressEvent.AudioTrackChange);
                UpdateStreamControls();
            });
        }

        private async Task<string> LoadPlaybackSubtitleAsync(string item, string source, EmbyMediaStream track, int? requested)
        {
            var session = _openingRoute?.Session ?? _session ?? throw new InvalidOperationException("Emby session is unavailable.");
            var client = _openingRoute?.Client ?? _embyClient ?? throw new InvalidOperationException("Emby client is unavailable.");
            var cancellation = _playback.OpenToken;
            var key = SubtitleEncoding.PreferenceKey(session, item, source, track.Index);
            int page = requested ?? _playbackPreferences.ReadSubtitleEncoding(key);
            try
            {
                return await client.GetSubtitleTextAsync(session, item, source, track.Index, track.Language,
                    track.DisplayTitle, page, reuseCurrent: requested.HasValue, cancellation: cancellation);
            }
            catch (System.IO.InvalidDataException) when (!requested.HasValue && page != SubtitleEncoding.Auto)
            {
                // The server may have replaced the file with a different encoding.
                var text = await client.GetSubtitleTextAsync(session, item, source, track.Index,
                    track.Language, track.DisplayTitle, reuseCurrent: true, cancellation: cancellation);
                cancellation.ThrowIfCancellationRequested();
                // Loading subtitles precedes the actual native open. Only the
                // final, successfully selected track may update preferences.
                _pendingEncodingReset = key;
                return text;
            }
        }

        private string? ActiveSubtitleKey()
        {
            if (_opening != null || _session == null || _orchestrator.CurrentDescriptor is not { } current ||
                current.SubtitleStreamIndex is not int index || _backend is not IExternalSubtitlePlayback ||
                !current.MediaSource.SubtitleStreams.Any(t => t.Index == index && t.IsExternal && SubtitleSelection.IsSupported(t)))
                return null;
            return SubtitleEncoding.PreferenceKey(_session, current.ItemId, current.MediaSource.Id, index);
        }

        private void UpdateSubtitleEncoding()
        {
            var key = ActiveSubtitleKey();
            var visible = key != null && SubtitleStreamBox.IsEnabled;
            SubtitleEncodingRow.Visibility = visible ? Visibility.Visible : Visibility.Collapsed;
            SubtitleEncodingBox.IsEnabled = visible;
            if (!visible) return;
            var page = _playbackPreferences.ReadSubtitleEncoding(key!);
            SubtitleEncodingBox.SelectedIndex = SubtitleEncoding.Choices.TakeWhile(p => p != page).Count();
        }

        private async void SubtitleEncodingBox_OnSelectionChanged(object sender, SelectionChangedEventArgs e)
        {
            int selection = SubtitleEncodingBox.SelectedIndex;
            if (_updatingStreamControls || _leaving || selection < 0 ||
                ActiveSubtitleKey() is not string key) return;
            var page = SubtitleEncoding.Choices[selection];
            if (_playbackPreferences.ReadSubtitleEncoding(key) == page) return;
            if (_playback.Busy)
            {
                UpdateStreamControls();
                return;
            }
            await RunPlaybackCommandAsync(async () =>
            {
                try
                {
                    if (!await _orchestrator.ReloadSubtitleEncodingAsync(page) || _leaving ||
                        ActiveSubtitleKey() != key) return;
                    _playbackPreferences.SaveSubtitleEncoding(key, page);
                    UpdateStatus(_orchestrator.State);
                }
                catch (Exception ex)
                {
                    PlaybackDiagnosticsLog.WriteLine("Subtitle encoding failed " + ex.GetType().Name);
                    if (!_leaving) UpdateStatus(_orchestrator.State,
                        AppLanguage.Text("无法使用此编码，请尝试其他编码", "Couldn’t use this encoding. Try another."));
                }
                finally
                {
                    if (!_leaving && !_playback.OpenToken.IsCancellationRequested) UpdateStreamControls();
                }
            });
        }

        private async void SubtitleStreamBox_OnSelectionChanged(object sender, SelectionChangedEventArgs e)
        {
            if (_updatingStreamControls)
            {
                return;
            }

            var option = SubtitleStreamBox.SelectedItem as StreamOption;
            if (option == null)
            {
                return;
            }

            if (_opening != null)
            {
                _openingInteraction = true;
                _opening.SelectTrack(_menuSource, EmbyStreamKind.Subtitle, option.StreamIndex);
                if (_opening.Menu is { } menu) _playback.RememberSelection(menu);
                UpdateTrackSummary();
                return;
            }
            await RunPlaybackCommandAsync(async () =>
            {
                try
                {
                    await _orchestrator.SwitchSubtitleStreamAsync(option.StreamIndex);
                }
                catch (Exception ex)
                {
                    PlaybackDiagnosticsLog.WriteLine("Subtitle switch failed " + ex.GetType().Name);
                    UpdateStreamControls();
                    UpdateStatus(_orchestrator.State, AppLanguage.Text("字幕切换失败", "Couldn’t switch subtitles"));
                    return;
                }
                UpdateStreamControls();
                UpdateStatus(_orchestrator.State);
                _playback.ReportProgress(PlaybackProgressEvent.SubtitleTrackChange);
            });
        }

        private async Task StartPlaybackAsync()
        {
            await PlaybackDiagnosticsLog.ClearAsync();
            PlaybackDiagnosticsLog.WriteBuildMarker(typeof(PlaybackPage));
            PlaybackDiagnosticsLog.WriteLine("Playback page start requested launch=" + (_launchRequest != null));
            if (_launchRequest != null)
            {
                await StartLaunchRequestPlaybackAsync(_launchRequest);
                return;
            }

            await StartManualPlaybackAsync();
        }

        private async Task StartLaunchRequestPlaybackAsync(PlaybackLaunchRequest request)
        {
            if (request.HasDirectStreamUrl)
            {
                await StartDirectStreamQualityRunPlaybackAsync(request);
                return;
            }

            try { await StartItemPlaybackAsync(request); }
            finally
            {
                if (_opening != null)
                {
                    _opening = null;
                    if (!_leaving) UpdateStreamControls();
                }
            }
        }

        private async Task StartManualPlaybackAsync()
        {
            ManualDebugPanel.Visibility = Visibility.Visible;
            ShowOverlay();
            await EnsureNativeSurfaceReadyAsync();
            var source = CreateManualSource();
            if (_leaving) return;
            _playback.BeginOpen();
            await _orchestrator.StartAsync(DemoItemId, new[] { source }, 0);
            _playback.Observe(0, confirmed: true);
            _fallbackDurationTicks = 0;
            RefreshTimelineDuration();
            _hasPlaybackContext = _orchestrator.CurrentDescriptor != null;
            _progressTimer.Stop();
            _currentItemName = "";
            NowPlayingBlock.Text = AppLanguage.Text("手动直连播放", "Manual Direct Stream");
            UpdateStatus(_orchestrator.State);
            UpdateProgressSlider();
            UpdateControlStates();
            UpdateStreamControls();
            if (_infoVisible)
            {
                UpdateInfo();
            }
        }

        private async Task StartItemPlaybackAsync(PlaybackLaunchRequest request)
        {
#if DEBUG
            var qualityStartup = CreateQualityRunStartup(request);
#endif
            _lastPlaybackFailureMessage = "";
            await PlaybackDiagnosticsLog.WriteLineAsync(
                "Item playback begin item=" + request.ItemId +
                " requestedSource=" + request.MediaSourceId +
                " startTicks=" + request.StartPositionTicks +
                " runtimeTicks=" + request.RuntimeTicks +
                " forceSdr=" + request.ForceSdrOutput);
            // Capability probes are synchronous OS calls. Keep diagnostics off the
            // interactive input path, especially while a picker is already visible.
            if (request.IsQualityRun) await LogXboxVideoCapabilitiesAsync();
            await PlaybackDiagnosticsLog.WriteLineAsync("Ensure Emby client begin");
            await EnsureEmbyClientAsync();
            await PlaybackDiagnosticsLog.WriteLineAsync("Ensure Emby client end session=" + (_session != null) + " client=" + (_embyClient != null));
            if (_embyClient == null || _session == null)
            {
                throw new InvalidOperationException("Sign in before playback.");
            }

            _currentItemName = request.ItemName;
            _fallbackDurationTicks = request.RuntimeTicks;
            _durationTicks = PlaybackTimelineDurationPolicy.Resolve(0, 0, _fallbackDurationTicks);
            NowPlayingBlock.Text = string.IsNullOrWhiteSpace(_currentItemName)
                ? request.ItemId
                : _currentItemName;
            UpdateStatus(CorePlaybackState.Opening);
            UpdateProgressSlider();
            UpdateControlStates();
            if (_opening == null) ShowOverlay();
            await Task.Yield();

            var cancellation = _playback.OpenToken;
            cancellation.ThrowIfCancellationRequested();
            var playbackInfoItemId = request.ItemId;
            var playbackInfoClient = _embyClient;
            var playbackInfoSession = _session;
#if DEBUG
            if (HarnessSession.Controls && !HarnessSession.Replaying)
                await VerifyOpeningPickerAsync();
            var playbackInfoStartedAtUtc = DateTimeOffset.UtcNow;
            AddQualityRunStartupStage(
                qualityStartup,
                "app.prepare",
                request.QualityCommandReceivedAtUtc,
                playbackInfoStartedAtUtc);
#endif
            await PlaybackDiagnosticsLog.WriteLineAsync("PlaybackInfo begin item=" + playbackInfoItemId);
            await PlaybackDiagnosticsLog.WriteLineAsync(
                "PlaybackInfo timeout guard begin timeoutMs=" +
                EmbyRequestTimeoutPolicy.InteractiveRequestTimeout.TotalMilliseconds);
            var sources = await InteractiveRequestGuard.WithTimeoutAsync(
                async () =>
                {
                    await PlaybackDiagnosticsLog.WriteLineAsync(
                        "PlaybackInfo request factory begin item=" + playbackInfoItemId).ConfigureAwait(false);
                    if (!request.IsQualityRun && request.PlaybackInfo is { } handoff &&
                        await handoff.ResolveAsync(playbackInfoSession, playbackInfoItemId, request.Preview,
                            request.MediaSourceId).WaitAsync(cancellation).ConfigureAwait(false) is { } reused)
                        return reused;
                    // Interactive playback needs the full picker. A preferred source is not a filter.
                    var playbackInfoSources = await playbackInfoClient.GetPlaybackInfoAsync(
                        playbackInfoSession,
                        playbackInfoItemId,
                        request.IsQualityRun ? request.MediaSourceId : string.Empty, cancellation).ConfigureAwait(false);
                    await PlaybackDiagnosticsLog.WriteLineAsync(
                        "PlaybackInfo request factory end count=" + playbackInfoSources.Count).ConfigureAwait(false);
                    return playbackInfoSources;
                },
                EmbyRequestTimeoutPolicy.InteractiveRequestTimeout).WaitAsync(cancellation);
            cancellation.ThrowIfCancellationRequested();
#if DEBUG
            var playbackInfoCompletedAtUtc = DateTimeOffset.UtcNow;
            AddQualityRunStartupStage(
                qualityStartup,
                "emby.playback-info",
                playbackInfoStartedAtUtc,
                playbackInfoCompletedAtUtc);
#endif
            await PlaybackDiagnosticsLog.WriteLineAsync("PlaybackInfo source count=" + sources.Count);
            cancellation.ThrowIfCancellationRequested();
            _recoverySources = PlaybackOrchestrator.SelectableSources(sources);
#if DEBUG
            // Check the pin without modifying the sources that production selection sees.
            if (HarnessSession.Remote && !_recoverySources.Any(s => s.Id == HarnessSession.Source))
            {
                HarnessSession.Mark("selection-failed");
                throw new InvalidOperationException("The pinned source is missing or ambiguous.");
            }
#endif
            if (_retrying && request.MediaSourceId.Length > 0 && !_recoverySources.Any(s => s.Id == request.MediaSourceId))
                throw new InvalidOperationException("The requested media source is unavailable.");
            if (sources.Count == 0)
            {
                throw new InvalidOperationException("No playable media source was returned by Emby.");
            }

#if DEBUG
            if (request.ForceSdrOutput)
            {
                await PlaybackDiagnosticsLog.WriteLineAsync("Force SDR output for diagnostics");
                sources = ApplyForcedSdrOutputForDiagnostics(sources);
            }
#endif

#if DEBUG
            var nativeSurfaceStartedAtUtc = DateTimeOffset.UtcNow;
            AddQualityRunStartupStage(
                qualityStartup,
                "app.source-selection",
                playbackInfoCompletedAtUtc,
                nativeSurfaceStartedAtUtc);
#endif
            await PlaybackDiagnosticsLog.WriteLineAsync("Ensure native surface begin");
            await EnsureNativeSurfaceReadyAsync();
#if DEBUG
            var nativeSurfaceCompletedAtUtc = DateTimeOffset.UtcNow;
            AddQualityRunStartupStage(
                qualityStartup,
                "app.native-surface",
                nativeSurfaceStartedAtUtc,
                nativeSurfaceCompletedAtUtc);
#endif
            await PlaybackDiagnosticsLog.WriteLineAsync("Ensure native surface end");
            UpdateStatus(CorePlaybackState.Opening);
            UpdateProgressSlider();
            UpdateControlStates();
            if (_opening == null) ShowOverlay();
            await Task.Yield();

#if DEBUG
            var nativeOpenStartedAtUtc = DateTimeOffset.UtcNow;
            AddQualityRunStartupStage(
                qualityStartup,
                "app.open-dispatch",
                nativeSurfaceCompletedAtUtc,
                nativeOpenStartedAtUtc);
#endif
            if (_leaving) return;
            cancellation.ThrowIfCancellationRequested();
            _playback.BeginOpen(request.StartPositionTicks);
            if (_opening is { } opening)
            {
                await opening.OpenAsync(_orchestrator, sources, () =>
                {
                    UpdateStreamControls();
                    UpdateControlStates();
                }, () => _leaving || cancellation.IsCancellationRequested);
                _opening = null;
            }
            else
            {
                await _orchestrator.StartAsync(
                    request.ItemId, sources, request.StartPositionTicks, request.MediaSourceId,
                    request.AudioStreamIndex, request.IsQualityRun ? request.SubtitleStreamIndex ?? -1 : request.SubtitleStreamIndex,
                    request.SubtitleLanguage);
            }
            cancellation.ThrowIfCancellationRequested();
            if (_leaving) return;
            RefreshTimelineDuration();
#if DEBUG
            var playbackStartedAtUtc = DateTimeOffset.UtcNow;
            AddQualityRunStartupStage(
                qualityStartup,
                "native.open",
                nativeOpenStartedAtUtc,
                playbackStartedAtUtc);
            CompleteQualityRunStartup(qualityStartup, playbackStartedAtUtc);
#endif
            PlaybackDiagnosticsLog.WriteLine(
                "Orchestrator start completed state=" + _orchestrator.State +
                " currentSource=" + (_orchestrator.CurrentMediaSource == null ? "" : _orchestrator.CurrentMediaSource.Id));
            if (_orchestrator.CurrentDescriptor == null)
            {
                _progressTimer.Stop();
                _hasPlaybackContext = false;
                UpdateStreamControls();
                UpdateStatus(_orchestrator.State, _lastPlaybackFailureMessage);
                ShowOverlay();
#if DEBUG
                ScheduleQualityRunCapture(request, qualityStartup);
                if (HarnessSession.Active) MarkHarnessOpenFailure();
#endif
                return;
            }
            _playback.Observe(_orchestrator.CurrentDescriptor.StartPositionTicks, confirmed: true);
            _hasPlaybackContext = _orchestrator.CurrentDescriptor != null;
            // Do not take focus from someone already editing a launch choice.
            if (!_moreVisible && !_openingInteraction) SetTransportTarget(null);
            UpdateControlStates();
            if (!_moreVisible && !_openingInteraction) ShowOverlay();
            if (!_suspended) _progressTimer.Start();
            _playback.QueuePlaybackStart();
            if (_suspended) await PauseForSuspensionAsync();
#if DEBUG
            ScheduleQualityRunCapture(request, qualityStartup);
            if (HarnessSession.Active) _ = ObserveHarnessPlaybackAsync();
#endif
            UpdateStatus(_orchestrator.State);
            UpdateProgressSlider();
            UpdateControlStates();
            UpdateStreamControls();
            if (_infoVisible)
            {
                UpdateInfo();
            }
        }

        private async Task StartDirectStreamQualityRunPlaybackAsync(PlaybackLaunchRequest request)
        {
#if DEBUG
            var qualityStartup = CreateQualityRunStartup(request);
#endif
            _lastPlaybackFailureMessage = "";
            await PlaybackDiagnosticsLog.WriteLineAsync(
                "Direct stream quality-run begin runId=" + request.QualityRunId +
                " urlLength=" + request.DirectStreamUrl.Length +
                " startTicks=" + request.StartPositionTicks);

            _currentItemName = string.IsNullOrWhiteSpace(request.ItemName)
                ? GetLaunchRequestDisplayName(request)
                : request.ItemName;
            _fallbackDurationTicks = request.RuntimeTicks;
            _durationTicks = PlaybackTimelineDurationPolicy.Resolve(0, 0, _fallbackDurationTicks);
            NowPlayingBlock.Text = _currentItemName;
            ManualDebugPanel.Visibility = Visibility.Collapsed;
            UpdateStatus(CorePlaybackState.Opening);
            UpdateProgressSlider();
            UpdateControlStates();
            ShowOverlay();
            await Task.Yield();

#if DEBUG
            var nativeSurfaceStartedAtUtc = DateTimeOffset.UtcNow;
            AddQualityRunStartupStage(
                qualityStartup,
                "app.prepare",
                request.QualityCommandReceivedAtUtc,
                nativeSurfaceStartedAtUtc);
#endif
            await EnsureNativeSurfaceReadyAsync();
#if DEBUG
            var nativeSurfaceCompletedAtUtc = DateTimeOffset.UtcNow;
            AddQualityRunStartupStage(
                qualityStartup,
                "app.native-surface",
                nativeSurfaceStartedAtUtc,
                nativeSurfaceCompletedAtUtc);
#endif
            var source = CreateDirectStreamQualityRunSource(request);
#if DEBUG
            var nativeOpenStartedAtUtc = DateTimeOffset.UtcNow;
            AddQualityRunStartupStage(
                qualityStartup,
                "app.open-dispatch",
                nativeSurfaceCompletedAtUtc,
                nativeOpenStartedAtUtc);
#endif
            if (_leaving) return;
            _playback.BeginOpen();
            await _orchestrator.StartAsync(
                GetDirectStreamQualityRunItemId(request),
                new[] { source },
                request.StartPositionTicks,
                source.Id);
            RefreshTimelineDuration();
#if DEBUG
            var playbackStartedAtUtc = DateTimeOffset.UtcNow;
            AddQualityRunStartupStage(
                qualityStartup,
                "native.open",
                nativeOpenStartedAtUtc,
                playbackStartedAtUtc);
            CompleteQualityRunStartup(qualityStartup, playbackStartedAtUtc);
#endif
            await PlaybackDiagnosticsLog.WriteLineAsync(
                "Direct stream quality-run start completed state=" + _orchestrator.State +
                " currentSource=" + (_orchestrator.CurrentMediaSource == null ? "" : _orchestrator.CurrentMediaSource.Id));
            if (_orchestrator.CurrentDescriptor == null)
            {
                _progressTimer.Stop();
                _hasPlaybackContext = false;
                UpdateStatus(_orchestrator.State, _lastPlaybackFailureMessage);
                ShowOverlay();
#if DEBUG
                ScheduleQualityRunCapture(request, qualityStartup);
                if (HarnessSession.Active) MarkHarnessOpenFailure();
#endif
                return;
            }

            _playback.Observe(request.StartPositionTicks, confirmed: true);
            _hasPlaybackContext = _orchestrator.CurrentDescriptor != null;
            // Opening can focus Back before Pause becomes available.
            SetTransportTarget(null);
            UpdateControlStates();
            ShowOverlay();
            if (!_suspended) _progressTimer.Start();
            _playback.QueuePlaybackStart();
            if (_suspended) await PauseForSuspensionAsync();
#if DEBUG
            ScheduleQualityRunCapture(request, qualityStartup);
#endif
            UpdateStatus(_orchestrator.State);
            UpdateProgressSlider();
            UpdateControlStates();
            UpdateStreamControls();
            if (_infoVisible)
            {
                UpdateInfo();
            }
        }

#if DEBUG
        private static PlaybackQualityStartup CreateQualityRunStartup(PlaybackLaunchRequest request)
        {
            return new PlaybackQualityStartup
            {
                CommandReceivedAt = request.QualityCommandReceivedAtUtc.ToString("O")
            };
        }

        private static void AddQualityRunStartupStage(
            PlaybackQualityStartup startup,
            string name,
            DateTimeOffset startedAtUtc,
            DateTimeOffset completedAtUtc)
        {
            startup.Stages.Add(new PlaybackQualityStartupStage
            {
                Name = name,
                StartedAt = startedAtUtc.ToString("O"),
                CompletedAt = completedAtUtc.ToString("O"),
                DurationMs = Math.Max(0, (completedAtUtc - startedAtUtc).TotalMilliseconds)
            });
        }

        private static void CompleteQualityRunStartup(
            PlaybackQualityStartup startup,
            DateTimeOffset playbackStartedAtUtc)
        {
            startup.PlaybackStartedAt = playbackStartedAtUtc.ToString("O");
            if (DateTimeOffset.TryParse(startup.CommandReceivedAt, out var commandReceivedAtUtc))
            {
                startup.StartupDurationMs =
                    Math.Max(0, (playbackStartedAtUtc - commandReceivedAtUtc).TotalMilliseconds);
            }
        }

        private void ScheduleQualityRunCapture(
            PlaybackLaunchRequest request,
            PlaybackQualityStartup startup)
        {
            if (!request.IsQualityRun)
            {
                return;
            }

            var descriptor = _orchestrator.CurrentDescriptor;
            if (descriptor == null)
            {
                var message = string.IsNullOrWhiteSpace(_lastPlaybackFailureMessage)
                    ? "Quality-run playback did not create a playback descriptor; state=" + _orchestrator.State + "."
                    : _lastPlaybackFailureMessage;
                _ = WriteQualityRunErrorReportAsync(new InvalidOperationException(message));
                return;
            }

            _ = CaptureQualityRunAsync(request, descriptor, startup);
        }

        private async Task CaptureQualityRunAsync(
            PlaybackLaunchRequest request,
            PlaybackDescriptor descriptor,
            PlaybackQualityStartup startup)
        {
            try
            {
                await PlaybackDiagnosticsLog.WriteLineAsync(
                    "QualityRun capture scheduled runId=" + request.QualityRunId +
                    " durationSeconds=" + request.QualityRunDurationSeconds +
                    " startupStages=" + startup.Stages.Count);

                var referenceCase = PlaybackQualityCaptureReferenceCaseFactory.Create(
                    request.QualityRunId,
                    descriptor,
                    request.QualityExpected,
                    request.QualityScenario,
                    seekTargetPositionTicks: request.QualitySeekTargetPositionTicks,
                    uri: request.QualitySourceLocator);
                var lifecycle = CreateQualityRunLifecycle(
                    request.StartPositionTicks,
                    GetCurrentPositionTicks(),
                    _orchestrator.State.ToString());
                var position = CreateQualityRunPosition(
                    request.StartPositionTicks,
                    request.QualitySeekTargetPositionTicks);
                var sampleObservationClock = Stopwatch.StartNew();
                var interaction = await RunQualityRunScenarioAsync(
                    request,
                    descriptor,
                    lifecycle,
                    position,
                    sampleObservationClock);
                var capturedDescriptor = _orchestrator.CurrentDescriptor ?? descriptor;
                var evidence = CaptureQualityRunEvidence(_backend, capturedDescriptor);
                EnrichQualityRunTimelineEvidence(position, evidence.MetricsProvider);
                await StopQualityRunPlaybackAsync(lifecycle);

                var environment = new PlaybackQualityEnvironment
                {
                    CollectorVersion = "app-hosted-quality-run-v0.1",
                    PlayerCoreVersion = "NoiraPlayer.Core",
                    SourceRevision = request.QualitySourceRevision,
                    BuildConfiguration = "Debug"
                };
                var execution = CreateAppHostedExecutionEvidence(
                    referenceCase,
                    request.QualityCommandReceivedAtUtc,
                    PlaybackQualityExecutionStatus.Completed,
                    sourceOpened: true,
                    request.QualityRunDurationSeconds * 1000.0,
                    sampleObservationClock.Elapsed.TotalMilliseconds,
                    evidence.MetricsProvider);

                var result = PlaybackQualityRuntimeEvidenceCollector.ComposeRunResult(
                    referenceCase,
                    capturedDescriptor,
                    evidence.Diagnostics,
                    evidence.MetricsProvider,
                    startup,
                    environment,
                    lifecycle,
                    position,
                    execution,
                    interaction);
                if (result.Report.Execution.SourceOpened)
                {
                    result.Report.Execution.OpenedSourceHash =
                        PlaybackQualitySourceFingerprint.ComputeOpenedMediaSignature(result.Report);
                    result.Report.Execution.OpenedSourceHashKind =
                        PlaybackQualitySourceFingerprint.OpenedMediaSignatureKind;
                }
                var relativePath = await WriteQualityRunReportAsync(request.QualityRunId, result);
                await WriteQualityRunCommandResultAsync("captured", relativePath);
                await PlaybackDiagnosticsLog.WriteLineAsync(
                    "QualityRun capture wrote " + relativePath);
            }
            catch (Exception ex)
            {
                await PlaybackDiagnosticsLog.WriteLineAsync(
                    "QualityRun capture exception " + ex.GetType().FullName + " " + ex.Message);
                await WriteQualityRunCommandResultAsync(
                    "capture-exception",
                    ex.GetType().FullName + " " + ex.Message);
            }
        }

        private static PlaybackQualityLifecycle CreateQualityRunLifecycle(
            long startPositionTicks,
            long capturedPositionTicks,
            string state)
        {
            var lifecycle = new PlaybackQualityLifecycle();
            lifecycle.Events.Add(new PlaybackQualityLifecycleEvent
            {
                Operation = "load",
                Status = "success",
                State = state,
                PositionTicks = startPositionTicks,
                Message = "app-hosted quality-run opened playback"
            });
            lifecycle.Events.Add(new PlaybackQualityLifecycleEvent
            {
                Operation = "play",
                Status = "success",
                State = state,
                PositionTicks = capturedPositionTicks,
                Message = "app-hosted quality-run captured playback sample"
            });

            return lifecycle;
        }

        private static PlaybackQualityPosition CreateQualityRunPosition(
            long requestedStartPositionTicks,
            long? seekTargetPositionTicks)
        {
            return new PlaybackQualityPosition
            {
                RequestedStartPositionTicks = Math.Max(0, requestedStartPositionTicks),
                SeekTargetPositionTicks = seekTargetPositionTicks
            };
        }

        private async Task<PlaybackQualityInteractionEvidence?> RunQualityRunScenarioAsync(
            PlaybackLaunchRequest request,
            PlaybackDescriptor descriptor,
            PlaybackQualityLifecycle lifecycle,
            PlaybackQualityPosition position,
            Stopwatch sampleObservationClock)
        {
            var duration = TimeSpan.FromSeconds(request.QualityRunDurationSeconds);
            var firstDelay = GetQualityRunProbeDelay(duration, 0.20);
            var shortDelay = GetQualityRunProbeDelay(duration, 0.05);
            PlaybackQualityInteractionEvidence? interaction = null;

            switch (request.QualityScenario)
            {
                case PlaybackQualityExecutionScenario.PauseResume:
                    await Task.Delay(firstDelay);
                    sampleObservationClock.Stop();
                    await _orchestrator.PauseAsync();
                    var positionBeforePauseTicks = GetCurrentPositionTicks();
                    var hasPauseBeforeMetrics = TryReadQualityRunMetrics(
                        out var pauseBeforeMetrics);
                    pauseBeforeMetrics.VideoPositionTicks = positionBeforePauseTicks;
                    var pauseDuration = request.QualityPauseSeconds > 0
                        ? TimeSpan.FromSeconds(request.QualityPauseSeconds)
                        : shortDelay;
                    var actualPauseClock = Stopwatch.StartNew();
                    await Task.Delay(pauseDuration);
                    actualPauseClock.Stop();
                    var positionDuringPauseTicks = GetCurrentPositionTicks();
                    var positionBeforeResumeTicks = positionDuringPauseTicks;
                    var resumeRecoveryClock = Stopwatch.StartNew();
                    await _orchestrator.ResumeAsync();
                    sampleObservationClock.Start();
                    var pauseResumeTimeoutAt = DateTimeOffset.UtcNow.AddSeconds(5);
                    var positionAfterResumeTicks = GetCurrentPositionTicks();
                    var pauseAfterMetrics = pauseBeforeMetrics;
                    var hasPauseAfterMetrics = false;
                    var pauseResumeRecovered = false;
                    while (DateTimeOffset.UtcNow < pauseResumeTimeoutAt)
                    {
                        await Task.Delay(TimeSpan.FromMilliseconds(100));
                        positionAfterResumeTicks = GetCurrentPositionTicks();
                        hasPauseAfterMetrics = TryReadQualityRunMetrics(
                            out pauseAfterMetrics);
                        pauseAfterMetrics.VideoPositionTicks = positionAfterResumeTicks;
                        pauseResumeRecovered = hasPauseBeforeMetrics &&
                            hasPauseAfterMetrics &&
                            PlaybackQualityInteractionEvidencePolicy.IsPauseResumeRecovered(
                                positionBeforePauseTicks,
                                positionDuringPauseTicks,
                                positionBeforeResumeTicks,
                                positionAfterResumeTicks,
                                pauseBeforeMetrics.RenderedVideoFrames,
                                pauseAfterMetrics.RenderedVideoFrames);
                        if (pauseResumeRecovered)
                        {
                            break;
                        }
                    }
                    resumeRecoveryClock.Stop();
                    if (hasPauseBeforeMetrics && hasPauseAfterMetrics)
                    {
                        interaction = PlaybackQualityInteractionCapture.CreatePauseResume(
                            requestedPauseDurationMs: pauseDuration.TotalMilliseconds,
                            actualPauseDurationMs: actualPauseClock.Elapsed.TotalMilliseconds,
                            recoveryDurationMs: resumeRecoveryClock.Elapsed.TotalMilliseconds,
                            positionBeforeTicks: positionBeforePauseTicks,
                            positionAfterTicks: positionAfterResumeTicks,
                            decodedVideoFramesBefore: pauseBeforeMetrics.DecodedVideoFrames,
                            decodedVideoFramesAfter: pauseAfterMetrics.DecodedVideoFrames,
                            renderedVideoFramesBefore: pauseBeforeMetrics.RenderedVideoFrames,
                            renderedVideoFramesAfter: pauseAfterMetrics.RenderedVideoFrames,
                            playbackFailed: !pauseResumeRecovered);
                    }
                    AddQualityRunLifecycleEvent(
                        lifecycle,
                        "pause",
                        pauseResumeRecovered ? "success" : "failed",
                        "app-hosted pause-resume paused position=" +
                        positionBeforePauseTicks + "->" + positionDuringPauseTicks +
                        " requestedPauseSeconds=" + request.QualityPauseSeconds);
                    AddQualityRunLifecycleEvent(
                        lifecycle,
                        "resume",
                        pauseResumeRecovered ? "success" : "failed",
                        "app-hosted pause-resume resumed position=" +
                        positionBeforeResumeTicks + "->" + positionAfterResumeTicks +
                        " renderedVideoFrames=" + pauseBeforeMetrics.RenderedVideoFrames +
                        "->" + pauseAfterMetrics.RenderedVideoFrames);
                    break;

                case PlaybackQualityExecutionScenario.Timeline:
                    await Task.Delay(firstDelay);
                    await RunQualityRunSeekProbeAsync(request, position, lifecycle);
                    break;

                case PlaybackQualityExecutionScenario.AudioSwitch:
                    await Task.Delay(firstDelay);
                    interaction = await RunQualityRunAudioSwitchScenarioAsync(descriptor, lifecycle);
                    break;

                case PlaybackQualityExecutionScenario.SubtitleSwitch:
                    await Task.Delay(firstDelay);
                    interaction = await RunQualityRunSubtitleSwitchScenarioAsync(
                        descriptor,
                        lifecycle,
                        sampleObservationClock);
                    break;

                case PlaybackQualityExecutionScenario.Playback:
                    break;

                default:
                    throw new InvalidOperationException(
                        "Unknown playback quality scenario: " + request.QualityScenario);
            }

            if (sampleObservationClock.Elapsed < duration)
            {
                await Task.Delay(duration - sampleObservationClock.Elapsed);
            }
            sampleObservationClock.Stop();

            return interaction;
        }

        private async Task<PlaybackQualityInteractionEvidence?> RunQualityRunAudioSwitchScenarioAsync(
            PlaybackDescriptor descriptor,
            PlaybackQualityLifecycle lifecycle)
        {
            var positionBeforeTicks = GetCurrentPositionTicks();
            var hasBeforeMetrics = TryReadQualityRunMetrics(out var beforeMetrics);
            beforeMetrics.VideoPositionTicks = positionBeforeTicks;
            var selectedBefore = beforeMetrics.SelectedAudioStreamIndex >= 0
                ? beforeMetrics.SelectedAudioStreamIndex
                : descriptor.AudioStreamIndex.GetValueOrDefault(-1);
            var target = descriptor.MediaSource.AudioStreams.FirstOrDefault(
                stream => stream.Index != selectedBefore);
            if (target == null)
            {
                AddQualityRunLifecycleEvent(
                    lifecycle,
                    "audio-switch",
                    "failed",
                    "app-hosted audio-switch scenario has no alternative audio stream");
                return null;
            }

            var submittedAudioFramesBefore = beforeMetrics.SubmittedAudioFrames;
            var stopwatch = Stopwatch.StartNew();
            await _orchestrator.SwitchAudioStreamAsync(target.Index);
            var operationDurationMs = stopwatch.Elapsed.TotalMilliseconds;
            var timeoutAt = DateTimeOffset.UtcNow.AddSeconds(8);
            var selected = _orchestrator.CurrentDescriptor?.AudioStreamIndex ?? -1;
            var positionAfterTicks = GetCurrentPositionTicks();
            var submittedAudioFramesAfter = submittedAudioFramesBefore;
            var recovered = false;
            var hasAfterMetrics = false;
            var afterMetrics = new PlaybackQualityMetricsSnapshot();
            while (DateTimeOffset.UtcNow < timeoutAt)
            {
                await Task.Delay(TimeSpan.FromMilliseconds(100));
                selected = _orchestrator.CurrentDescriptor?.AudioStreamIndex ?? -1;
                positionAfterTicks = GetCurrentPositionTicks();
                hasAfterMetrics = TryReadQualityRunMetrics(out afterMetrics);
                submittedAudioFramesAfter = afterMetrics.SubmittedAudioFrames;
                recovered = PlaybackQualityInteractionEvidencePolicy.IsAudioSwitchRecovered(
                    target.Index,
                    selected,
                    positionBeforeTicks,
                    positionAfterTicks,
                    submittedAudioFramesBefore,
                    submittedAudioFramesAfter);
                if (recovered)
                {
                    break;
                }
            }
            var recoveryDurationMs = stopwatch.Elapsed.TotalMilliseconds;
            afterMetrics.VideoPositionTicks = positionAfterTicks;
            AddQualityRunLifecycleEvent(
                lifecycle,
                "audio-switch",
                recovered ? "success" : "failed",
                "app-hosted audio-switch target=" + target.Index +
                " selected=" + selected +
                " position=" + positionBeforeTicks + "->" + positionAfterTicks +
                " submittedAudioFrames=" + submittedAudioFramesBefore +
                "->" + submittedAudioFramesAfter);

            return hasBeforeMetrics && hasAfterMetrics
                ? CreateQualityRunInteractionEvidence(
                    "audio-switch",
                    operationDurationMs,
                    recoveryDurationMs,
                    null,
                    beforeMetrics,
                    afterMetrics,
                    lifecycle)
                : null;
        }

        private bool TryReadQualityRunInteractionMetrics(
            out ulong renderedVideoFrames,
            out ulong submittedAudioFrames)
        {
            renderedVideoFrames = 0;
            submittedAudioFrames = 0;
            if (!(_backend is IPlaybackQualityMetricsProvider provider) ||
                !provider.TryGetQualityMetrics(out var metrics) ||
                metrics == null)
            {
                return false;
            }

            renderedVideoFrames = metrics.RenderedVideoFrames;
            submittedAudioFrames = metrics.SubmittedAudioFrames;
            return true;
        }

        private void MarkHarnessOpenFailure()
        {
            if (TryReadQualityRunMetrics(out var m))
                HarnessSession.Mark($"stream {m.ObservedVideoCodec} {m.ObservedVideoWidth}x{m.ObservedVideoHeight} range={m.ObservedHdrKind} dv={m.ObservedIsDolbyVision} profile={m.ObservedDolbyVisionProfile} compatibility={m.ObservedDolbyVisionCompatibilityId} hdr10base={m.ObservedHasHdr10BaseLayer}");
            // Preserve the reason without forwarding a native error that may contain a private URL.
            if (_lastPlaybackFailureMessage.Contains("Dolby Vision Profile 5 requires a compatible system video extension.", StringComparison.Ordinal))
                HarnessSession.Mark("dv5-extension-unavailable");
            else if (_lastPlaybackFailureMessage.Contains("Dolby Vision Profile 5 without HDR10 or HLG fallback is not supported by the native renderer.", StringComparison.Ordinal))
                HarnessSession.Mark("dv5-disabled");
            HarnessSession.Mark("open-failed " + _orchestrator.State);
        }

        // Exercise the same page handler as the gamepad pump.
        private async Task<bool> RouteHarnessKeyAsync(VirtualKey key, string action)
        {
            if (!ReferenceEquals(Frame?.Content, this) ||
                !await HandlePlaybackKeyAsync(key, false, InputPhase.Pressed) ||
                (key != VirtualKey.GamepadA && !await HandlePlaybackKeyAsync(key, false, InputPhase.Released)))
            {
                HarnessSession.Mark("input-failed " + action);
                return false;
            }
            HarnessSession.Mark("page-input " + action + " " + key);
            return true;
        }

        private async Task VerifyOpeningPickerAsync()
        {
            for (var i = 0; i < 40 && !_keyHandlerAttached; i++) await Task.Delay(25);
            if (_orchestrator.CurrentDescriptor != null || !SourceBox.IsEnabled ||
                (SourceBox.SelectedItem as SourceOption)?.Id != "fixture-alt" ||
                _transportNavigation.Current != PlaybackTransportFocusTarget.Source ||
                !await RouteHarnessKeyAsync(VirtualKey.GamepadA, "opening") || !_moreVisible)
                throw new InvalidOperationException("Missing launch picker.");
            for (var i = 0; i < 30 && !SourceBox.IsDropDownOpen; i++) await Task.Delay(50);
            if (!SourceBox.IsDropDownOpen) throw new InvalidOperationException("Launch picker did not open.");
            SourceBox.SelectedItem = SourceBox.Items.OfType<SourceOption>().Single(s => s.Id == "fixture-source");
            SourceBox.IsDropDownOpen = false;
            for (var i = 0; i < 30 && _refreshAfterPopup; i++) await Task.Delay(50);
            if (!SubtitleStreamBox.IsEnabled || SubtitleStreamBox.SelectedIndex != 1)
                throw new InvalidOperationException("Missing preview subtitle.");
            SubtitleStreamBox.SelectedIndex = 0;
            CloseMoreDrawer();
            HarnessSession.Mark("opening-edited");
        }

        private async Task VerifyScrubRoutingAsync()
        {
            ShowOverlay();
            FocusTransportTarget(PlaybackTransportFocusTarget.Timeline);
            foreach (var key in new[] { VirtualKey.GamepadDPadLeft, VirtualKey.GamepadLeftShoulder })
            {
                var origin = GetCurrentPositionTicks();
                if (!OnTimeline || !await HandlePlaybackKeyAsync(key, false, InputPhase.Pressed))
                    throw new InvalidOperationException("Timeline input");
                await Task.Delay(550);
                if (!await HandlePlaybackKeyAsync(key, false, InputPhase.Released) ||
                    !_seekGesture.IsPreviewing || _seekGesture.HasDeadline ||
                    (key == VirtualKey.GamepadDPadLeft ? _seekGesture.TargetTicks > origin - TimeSpan.FromSeconds(10).Ticks
                        : _seekGesture.TargetTicks != 0))
                    throw new InvalidOperationException("Held preview");
                if (!await HandlePlaybackKeyAsync(VirtualKey.GamepadB, false, InputPhase.Pressed) ||
                    _seekGesture.HasPendingTarget || !_overlayVisible || !OnTimeline)
                    throw new InvalidOperationException("Cancel preview");
                HarnessSession.Mark("preview-canceled " + key);
            }
        }

        private async Task VerifySourceSwitchAsync()
        {
            // Use the transport and native picker, not a direct call to the orchestrator.
            if (!SourceButton.IsEnabled || !SourceBox.IsEnabled || SourceBox.Items.Count != 2)
                throw new InvalidOperationException("Missing alternative source");
            ShowOverlay();
            FocusTransportTarget(PlaybackTransportFocusTarget.Pause);
            foreach (var key in new[] { VirtualKey.GamepadDPadLeft,
                VirtualKey.GamepadDPadLeft, VirtualKey.GamepadDPadLeft, VirtualKey.GamepadA })
            {
                if (!await HandlePlaybackKeyAsync(key, false, InputPhase.Pressed))
                    throw new InvalidOperationException("Unrouted source action");
                await HandlePlaybackKeyAsync(key, false, InputPhase.Released);
            }
            for (int i = 0; i < 30 && !SourceBox.IsDropDownOpen; i++) await Task.Delay(50);
            HarnessSession.Mark($"source-menu {_transportNavigation.DrawerOrigin} {GetFocusedMoreDrawerTarget()} {SourceBox.IsDropDownOpen} {SourceBox.SelectedIndex}");
            if (!SourceBox.IsDropDownOpen || SourceBox.SelectedIndex != 0)
                throw new InvalidOperationException("Source menu did not open");
            var before = GetCurrentPositionTicks();
            HarnessSession.Mark("source-picker " + before);
            // XAML owns the popup. Simulate its commit, exercising the real SelectionChanged path.
            SourceBox.SelectedIndex = 1;
            SourceBox.IsDropDownOpen = false;
            for (int i = 0; i < 100 && (_playback.Busy || _orchestrator.CurrentMediaSource?.Id != "fixture-alt"); i++)
                await Task.Delay(50);
            var descriptor = _orchestrator.CurrentDescriptor;
            if (descriptor?.MediaSource.Id != "fixture-alt" || descriptor.AvailableSources.Count != 2 ||
                Math.Abs(descriptor.StartPositionTicks - before) > TimeSpan.TicksPerSecond)
                throw new InvalidOperationException("Switch failed");
            // Return to unobscured playback before comparing captured frame markers.
            // B is handled on press only. Sending it with no overlay would exit.
            if (_moreVisible && (!await HandlePlaybackKeyAsync(VirtualKey.GamepadB, false, InputPhase.Pressed) || _moreVisible))
                throw new InvalidOperationException("Source drawer did not close");
            if (_overlayVisible && (!await HandlePlaybackKeyAsync(VirtualKey.GamepadB, false, InputPhase.Pressed) || _overlayVisible))
                throw new InvalidOperationException("Transport did not close");
            HarnessSession.Mark("source-unobscured");
            for (var i = 0; i < 3; ++i)
            {
                await Task.Delay(450);
                if (TryReadQualityRunMetrics(out var m))
                    HarnessSession.Mark($"source-clock {m.ObservedVideoWidth} {m.VideoPositionTicks} {m.AudioClockTicks} {m.RenderedVideoFrames}");
            }
        }

        private async Task ObserveSeekComparisonAsync()
        {
            await Task.Delay(3000);
            if (!IsPlaybackSeekable() || !TryReadQualityRunMetrics(out var initial) || initial.RenderedVideoFrames < 10)
                throw new InvalidOperationException("Seek comparison needs active playback");
            HarnessSession.Mark(FormattableString.Invariant($"seek-source codec={initial.ObservedVideoCodec} width={initial.ObservedVideoWidth} height={initial.ObservedVideoHeight} rate={initial.ObservedVideoFrameRate:F3} range={initial.ObservedHdrKind} profile={initial.ObservedDolbyVisionProfile} transfer={initial.ObservedColorTransfer}"));
            foreach (var target in HarnessSession.SeekTargets)
            {
                if (!TryReadQualityRunMetrics(out var before) || !ReferenceEquals(Frame?.Content, this))
                    throw new InvalidOperationException();
                HarnessSession.Mark($"seek-probe request={target} from={before.VideoPositionTicks}");
                await ConfirmSeekAsync(target);
                if (!await WaitForQualityRunSeekPresentationAsync(target, TimeSpan.FromSeconds(8)) ||
                    !TryReadQualityRunMetrics(out var landed))
                    throw new InvalidOperationException();
                await Task.Delay(1000);
                if (!TryReadQualityRunMetrics(out var m) || m.FirstPresentedPositionTicks != landed.FirstPresentedPositionTicks ||
                    m.VideoPositionTicks <= landed.VideoPositionTicks || m.AudioClockTicks <= landed.AudioClockTicks ||
                    m.RenderedVideoFrames <= landed.RenderedVideoFrames || _orchestrator.State != CorePlaybackState.Playing)
                    throw new InvalidOperationException();
                HarnessSession.Mark(FormattableString.Invariant($"seek-result target={target} first={m.FirstPresentedPositionTicks} recovery={m.SeekRecoveryDurationMs:F2} execution={m.SeekExecutionDurationMs:F2} reposition={m.SeekMediaRepositionDurationMs:F2} preroll={m.SeekPrerollRenderDurationMs:F2} skipped={m.SeekPrerollDroppedFrames} drops={m.DroppedVideoFrames} hit={m.SeekPacketCacheHit} hw={m.HardwareDecodedVideoFrames} sw={m.SoftwareDecodedVideoFrames} decode50={landed.VideoDecodeDurationMsP50:F2} read50={landed.VideoDecodePacketReadDurationMsP50:F2} read95={landed.VideoDecodePacketReadDurationMsP95:F2} errors={m.ReadErrorCount} retries={m.ReadRetryCount} video={m.VideoPositionTicks} audio={m.AudioClockTicks}"));
            }
            if (Frame != null && ReferenceEquals(Frame.Content, this) && Frame.CanGoBack) Frame.GoBack();
        }

        private void MarkHarnessPipeline(PlaybackQualityMetricsSnapshot metrics, bool inspectOutput)
        {
            if (HarnessSession.Remote) HarnessSession.Mark(FormattableString.Invariant($"quality {metrics.VideoPositionTicks} {metrics.DroppedVideoFrames} {metrics.SeekPrerollDroppedFrames} {metrics.HardwareDecodedVideoFrames} {metrics.SoftwareDecodedVideoFrames} {metrics.MaxFrameGapMs:F1} {metrics.RenderIntervalMsP99:F1} {metrics.AudioStarvedPasses} {metrics.VideoStarvedPasses} {_orchestrator.State}"));
            if (inspectOutput && _backend is IPlaybackBackendDiagnostics diagnostics)
            {
                var d = diagnostics.DisplayStatus;
                HarnessSession.Mark(FormattableString.Invariant($"stream {metrics.ObservedVideoCodec} {metrics.ObservedVideoWidth}x{metrics.ObservedVideoHeight} {metrics.ObservedVideoFrameRate:F3} range={metrics.ObservedHdrKind} primaries={metrics.ObservedColorPrimaries} transfer={metrics.ObservedColorTransfer} dv={metrics.ObservedIsDolbyVision} profile={metrics.ObservedDolbyVisionProfile} compatibility={metrics.ObservedDolbyVisionCompatibilityId} hdr10base={metrics.ObservedHasHdr10BaseLayer}"));
                HarnessSession.Mark($"display status={d.HdrStatus} available={d.IsHdrDisplayAvailable} active={d.IsHdrOutputActive} tenBit={d.IsTenBitSwapChain} format={d.SwapChainFormat} swap={d.SwapChainColorSpace} input={d.VideoProcessorInputColorSpace} output={d.VideoProcessorOutputColorSpace} validated={d.IsVideoProcessorColorSpaceValidated}");
                if (d.VideoProcessorConversionStatus == "rgb-shader-scale")
                    HarnessSession.Mark("rgb-shader-scale");
                else if (metrics.ObservedIsDolbyVision && metrics.ObservedDolbyVisionProfile == 5 &&
                    d.IsHdrOutputActive && d.VideoProcessorConversionStatus != "validated")
                    HarnessSession.Mark("dv5-conversion-failed");
            }
        }

        // Exercise the same page selections as the drawer. Only the local
        // two-track test clip has a second reference tone and repeating cues.
        private async Task VerifyHarnessTracksAsync()
        {
            if (_orchestrator.CurrentDescriptor is not { } source || !TryReadQualityRunMetrics(out var before))
                throw new InvalidOperationException();
            var alternate = source.MediaSource.AudioStreams.FirstOrDefault(s => s.Index != before.SelectedAudioStreamIndex);
            if (alternate != null && before.SelectedAudioStreamIndex >= 0)
            {
                HarnessSession.Mark("audio-switch-start");
                AudioStreamBox.SelectedItem = AudioStreamBox.Items.OfType<StreamOption>().First(o => o.StreamIndex == alternate.Index);
                for (int i = 0; i < 80; i++)
                {
                    await Task.Delay(100);
                    if (!TryReadQualityRunMetrics(out var next) ||
                        !PlaybackQualityInteractionEvidencePolicy.IsAudioSwitchRecovered(
                            alternate.Index, next.SelectedAudioStreamIndex, before.VideoPositionTicks, next.VideoPositionTicks,
                            before.SubmittedAudioFrames, next.SubmittedAudioFrames)) continue;
                    HarnessSession.Mark("audio-switch-verified");
                    await Task.Delay(2800);
                    break;
                }
            }
            var track = source.MediaSource.SubtitleStreams.FirstOrDefault();
            if (track == null) return;
            var off = SubtitleStreamBox.Items.OfType<StreamOption>().First(o => o.StreamIndex == null);
            SubtitleStreamBox.SelectedItem = off;
            await Task.Delay(500);
            var previous = ReadQualityRunSubtitleCueCount();
            SubtitleStreamBox.SelectedItem = SubtitleStreamBox.Items.OfType<StreamOption>().First(o => o.StreamIndex == track.Index);
            for (int i = 0; i < 80; i++)
            {
                await Task.Delay(100);
                if (!TryReadQualityRunSubtitleState(out var selected, out _, out var rendered) ||
                    selected != track.Index || rendered <= previous) continue;
                SubtitleStreamBox.SelectedItem = SubtitleStreamBox.Items.OfType<StreamOption>().First(o => o.StreamIndex == null);
                await Task.Delay(500);
                if (!TryReadQualityRunSubtitleState(out selected, out _, out var stopped) || selected >= 0) return;
                await Task.Delay(1500);
                if (TryReadQualityRunSubtitleState(out selected, out _, out var after) && selected < 0 && after == stopped)
                    HarnessSession.Mark("subtitle-verified");
                return;
            }
        }

        private async Task ObserveHarnessPlaybackAsync()
        {
            try
            {
                if (HarnessSession.SeekTargets.Length > 0)
                {
                    await ObserveSeekComparisonAsync();
                    return;
                }
                var remote = HarnessSession.Remote;
                var controls = HarnessSession.Controls;
                if (remote)
                {
                    // Verify the resolved version on both opens without disclosing private IDs.
                    var descriptor = _orchestrator.CurrentDescriptor;
                    if (descriptor == null || descriptor.ItemId != HarnessSession.Item || descriptor.MediaSource.Id != HarnessSession.Source)
                    {
                        HarnessSession.Mark("selection-failed");
                        return;
                    }
                    HarnessSession.Mark("source-pinned");
                }
                void RememberSavedClock(long ticks)
                {
                    if (remote && !HarnessSession.RequiresLogin)
                        SavedHarnessProgress.Record(ApplicationData.Current.LocalSettings.Values,
                            _session?.LocalAccountId, HarnessSession.Item, HarnessSession.Source, ticks);
                }
                if (HarnessSession.Replaying)
                {
                    long lastClock = 0;
                    for (int i = 0; i < 6; i++)
                    {
                        await Task.Delay(500);
                        if (TryReadQualityRunMetrics(out var replay))
                        {
                            lastClock = replay.AudioClockTicks;
                            HarnessSession.Mark($"replay-clock {replay.VideoPositionTicks} {replay.AudioClockTicks} {replay.RenderedVideoFrames}");
                            if (remote) MarkHarnessPipeline(replay, i == 3);
                        }
                    }
                    RememberSavedClock(lastClock);
                    if (HarnessSession.TestRoute) await VerifyHarnessRoutesAsync();
                    if (controls)
                        await VerifyScrubRoutingAsync();
                    if (Frame != null && ReferenceEquals(Frame.Content, this) && Frame.CanGoBack) Frame.GoBack();
                    return;
                }
                var extra = HarnessSession.Scenario == "soak" ? 1140 : 0;
                var pauseAt = controls ? -1 : 69 + extra;
                var seekAt = controls ? 34 : 93 + extra;
                for (var i = 0; i < (remote ? 124 + extra : controls ? seekAt + 8 : 24) && ReferenceEquals(Frame?.Content, this); i++)
                {
                    await Task.Delay(500);
                    if (_orchestrator.State == CorePlaybackState.Failed || _orchestrator.State == CorePlaybackState.Stopped)
                    {
                        HarnessSession.Mark("playback-failed " + _orchestrator.State);
                        return;
                    }
                    if (TryReadQualityRunMetrics(out var metrics))
                    {
                        HarnessSession.Mark($"metrics {metrics.RenderedVideoFrames} {metrics.SubmittedAudioFrames} {metrics.AudioClockTicks}");
                        MarkHarnessPipeline(metrics, i % 10 == 3);
                        if (extra > 0 && (i % 20 == 0 || i == pauseAt))
                            HarnessSession.Mark($"memory {Windows.System.MemoryManager.AppMemoryUsage} {Windows.System.MemoryManager.AppMemoryUsageLimit}");
                        // Opening the picker takes a variable time. Drive the numbered
                        // clip from its clock, after the full ten-second capture window.
                        if (controls && pauseAt < 0 && metrics.AudioClockTicks >= TimeSpan.FromMilliseconds(11500).Ticks)
                        {
                            pauseAt = i;
                            seekAt = i + 3;
                        }
                        if (i == pauseAt)
                        {
                            HarnessSession.Mark("pause");
                            if (!await RouteHarnessKeyAsync(VirtualKey.GamepadA, "pause")) return;
                            await Task.Delay(150);
                            if (_orchestrator.State != CorePlaybackState.Paused || PauseFlash.Visibility != Visibility.Visible)
                            {
                                HarnessSession.Mark("pause-failed");
                                return;
                            }
                            HarnessSession.Mark("paused " + GetCurrentPositionTicks());
                            await Task.Delay(1200);
                            if (PlaybackBadge.Visibility != Visibility.Visible || PlaybackBadge.ActualWidth <= 0 ||
                                PlaybackBadgeText.Text != AppLanguage.Text("已暂停", "Paused") || PauseFlash.Visibility != Visibility.Collapsed)
                            {
                                HarnessSession.Mark("pause-badge-failed");
                                return;
                            }
                            HarnessSession.Mark("resume " + GetCurrentPositionTicks());
                            if (!await RouteHarnessKeyAsync(VirtualKey.GamepadA, "resume")) return;
                            await Task.Delay(150);
                            if (PlaybackBadge.Visibility != Visibility.Collapsed)
                            {
                                HarnessSession.Mark("resume-badge-failed");
                                return;
                            }
                        }
                        if (i == seekAt)
                        {
                            RememberSavedClock(metrics.AudioClockTicks);
                            HarnessSession.Mark("seek " + GetCurrentPositionTicks());
                            // Two forward taps and a correction must land at +10 s in one seek.
                            if (!await RouteHarnessKeyAsync(VirtualKey.GamepadDPadRight, "seek")) return;
                            await Task.Delay(120);
                            if (!await RouteHarnessKeyAsync(VirtualKey.GamepadDPadRight, "seek")) return;
                            await Task.Delay(120);
                            if (!await RouteHarnessKeyAsync(VirtualKey.GamepadDPadLeft, "seek")) return;
                            var wait = Stopwatch.StartNew();
                            while ((_seekGesture.HasPendingTarget || _seekingTo.HasValue) && wait.ElapsedMilliseconds < 15000)
                                await Task.Delay(25);
                            if (_seekGesture.HasPendingTarget || _seekingTo.HasValue)
                            {
                                HarnessSession.Mark("seek-failed timeout");
                                return;
                            }
                        }
                        if (i == seekAt + 5)
                        {
                            HarnessSession.Mark(FormattableString.Invariant($"landing target={metrics.SeekDemuxTargetTicks} first={metrics.FirstPresentedPositionTicks} recovery={metrics.SeekRecoveryDurationMs:F1} driftP99={metrics.AudioVideoDriftMsP99:F1}"));
                            HarnessSession.Mark(FormattableString.Invariant($"seek-timing hit={metrics.SeekPacketCacheHit} window={metrics.SeekPacketCacheWindowDurationTicks} lock={metrics.SeekLockWaitDurationMs:F1} quiesce={metrics.SeekQuiesceDurationMs:F1} reposition={metrics.SeekMediaRepositionDurationMs:F1} preroll={metrics.SeekPrerollRenderDurationMs:F1} execution={metrics.SeekExecutionDurationMs:F1}"));
                        }
                    }
                }
                if (controls) await VerifySourceSwitchAsync();
                if (HarnessSession.Scenario == "tracks") await VerifyHarnessTracksAsync();
                HarnessSession.Mark($"return-attempt {Frame?.CanGoBack}");
                if (Frame != null && ReferenceEquals(Frame.Content, this) && Frame.CanGoBack) Frame.GoBack();
            }
            catch (Exception ex) { HarnessSession.Mark("observe-failed " + ex.GetType().Name); }
        }

        private bool TryReadQualityRunMetrics(out PlaybackQualityMetricsSnapshot metrics)
        {
            metrics = new PlaybackQualityMetricsSnapshot();
            return _backend is IPlaybackQualityMetricsProvider provider &&
                provider.TryGetQualityMetrics(out metrics) &&
                metrics != null;
        }

        private async Task<PlaybackQualityInteractionEvidence?> RunQualityRunSubtitleSwitchScenarioAsync(
            PlaybackDescriptor descriptor,
            PlaybackQualityLifecycle lifecycle,
            Stopwatch sampleObservationClock)
        {
            var target = descriptor.MediaSource.SubtitleStreams.FirstOrDefault(
                stream => stream.Index != descriptor.SubtitleStreamIndex);
            if (target == null)
            {
                AddQualityRunLifecycleEvent(
                    lifecycle,
                    "subtitle-switch",
                    "failed",
                    "app-hosted subtitle-switch scenario has no selectable subtitle stream");
                return null;
            }

            var baselineCueCount = ReadQualityRunSubtitleCueCount();
            var baselineDecodedCueCount = ReadQualityRunSubtitleDecodedCueCount();
            sampleObservationClock.Stop();
            await _orchestrator.PauseAsync();
            AddQualityRunLifecycleEvent(
                lifecycle,
                "pause",
                "success",
                "app-hosted subtitle-switch scenario paused playback");
            var positionBeforeTicks = GetCurrentPositionTicks();
            var hasBeforeMetrics = TryReadQualityRunMetrics(out var beforeMetrics);
            beforeMetrics.VideoPositionTicks = positionBeforeTicks;
            var stopwatch = Stopwatch.StartNew();
            await _orchestrator.SwitchSubtitleStreamAsync(target.Index);
            var operationDurationMs = stopwatch.Elapsed.TotalMilliseconds;
            await _orchestrator.ResumeAsync();
            sampleObservationClock.Start();
            AddQualityRunLifecycleEvent(
                lifecycle,
                "resume",
                "success",
                "app-hosted subtitle-switch scenario resumed playback");

            var timeoutAt = DateTimeOffset.UtcNow.AddSeconds(8);
            var selectedIndex = -1;
            var decodedCueCount = baselineDecodedCueCount;
            var cueCount = baselineCueCount;
            var positionAfterTicks = positionBeforeTicks;
            var renderedVideoFramesAfter = beforeMetrics.RenderedVideoFrames;
            var playbackRecovered = false;
            double? recoveryDurationMs = null;
            double? cueRenderDurationMs = null;
            var hasAfterMetrics = false;
            var afterMetrics = new PlaybackQualityMetricsSnapshot();
            while (DateTimeOffset.UtcNow < timeoutAt)
            {
                await Task.Delay(TimeSpan.FromMilliseconds(100));
                var hasSubtitleState = TryReadQualityRunSubtitleState(
                        out selectedIndex,
                        out decodedCueCount,
                        out cueCount);
                hasAfterMetrics = TryReadQualityRunMetrics(out afterMetrics);
                positionAfterTicks = GetCurrentPositionTicks();
                renderedVideoFramesAfter = afterMetrics.RenderedVideoFrames;
                if (!playbackRecovered &&
                    selectedIndex == target.Index &&
                    positionAfterTicks > positionBeforeTicks &&
                    renderedVideoFramesAfter > beforeMetrics.RenderedVideoFrames)
                {
                    playbackRecovered = true;
                    recoveryDurationMs = stopwatch.Elapsed.TotalMilliseconds;
                }
                if (!cueRenderDurationMs.HasValue &&
                    hasSubtitleState &&
                    selectedIndex == target.Index &&
                    cueCount > baselineCueCount)
                {
                    cueRenderDurationMs = stopwatch.Elapsed.TotalMilliseconds;
                }
                if (playbackRecovered && cueRenderDurationMs.HasValue)
                {
                    break;
                }
            }

            var succeeded = playbackRecovered && cueRenderDurationMs.HasValue;
            afterMetrics.VideoPositionTicks = positionAfterTicks;
            AddQualityRunLifecycleEvent(
                lifecycle,
                "subtitle-switch",
                succeeded ? "success" : "failed",
                "app-hosted subtitle-switch target=" + target.Index +
                " selected=" + selectedIndex +
                " position=" + positionBeforeTicks + "->" + positionAfterTicks +
                " renderedVideoFrames=" + beforeMetrics.RenderedVideoFrames + "->" + renderedVideoFramesAfter +
                " decodedCueCount=" + baselineDecodedCueCount + "->" + decodedCueCount +
                " cueRenderCount=" + baselineCueCount + "->" + cueCount);

            return hasBeforeMetrics && hasAfterMetrics
                ? CreateQualityRunInteractionEvidence(
                    "subtitle-switch",
                    operationDurationMs,
                    recoveryDurationMs ?? stopwatch.Elapsed.TotalMilliseconds,
                    cueRenderDurationMs,
                    beforeMetrics,
                    afterMetrics,
                    lifecycle)
                : null;
        }

        private static PlaybackQualityInteractionEvidence? CreateQualityRunInteractionEvidence(
            string scenario,
            double operationDurationMs,
            double recoveryDurationMs,
            double? cueRenderDurationMs,
            PlaybackQualityMetricsSnapshot before,
            PlaybackQualityMetricsSnapshot after,
            PlaybackQualityLifecycle lifecycle)
        {
            try
            {
                return PlaybackQualityInteractionCapture.Create(
                    scenario,
                    operationDurationMs,
                    recoveryDurationMs,
                    cueRenderDurationMs,
                    before,
                    after);
            }
            catch (InvalidOperationException ex)
            {
                lifecycle.Events.Add(new PlaybackQualityLifecycleEvent
                {
                    Operation = scenario,
                    Status = "failed",
                    Message = "app-hosted interaction evidence rejected: " + ex.Message
                });
                return null;
            }
        }

        private ulong ReadQualityRunSubtitleCueCount()
        {
            return TryReadQualityRunSubtitleState(out _, out _, out var cueCount)
                ? cueCount
                : 0;
        }

        private ulong ReadQualityRunSubtitleDecodedCueCount()
        {
            return TryReadQualityRunSubtitleState(out _, out var decodedCueCount, out _)
                ? decodedCueCount
                : 0;
        }

        private bool TryReadQualityRunSubtitleState(
            out int selectedSubtitleStreamIndex,
            out ulong subtitleDecodedCueCount,
            out ulong subtitleCueRenderCount)
        {
            selectedSubtitleStreamIndex = -1;
            subtitleDecodedCueCount = 0;
            subtitleCueRenderCount = 0;
            if (!(_backend is IPlaybackQualityMetricsProvider provider) ||
                !provider.TryGetQualityMetrics(out var metrics) ||
                metrics == null)
            {
                return false;
            }

            selectedSubtitleStreamIndex = metrics.SelectedSubtitleStreamIndex;
            subtitleDecodedCueCount = metrics.SubtitleDecodedCueCount;
            subtitleCueRenderCount = metrics.SubtitleCueRenderCount;
            return true;
        }

        private async Task RunQualityRunSeekProbeAsync(
            PlaybackLaunchRequest request,
            PlaybackQualityPosition position,
            PlaybackQualityLifecycle lifecycle)
        {
            var shortDelay = GetQualityRunProbeDelay(TimeSpan.FromSeconds(1), 0.10);
            if (IsPlaybackSeekable())
            {
                var seekTargetTicks = request.QualitySeekTargetPositionTicks ??
                    throw new InvalidOperationException(
                        "Timeline quality-run requires an explicit seek target.");
                position.SeekTargetPositionTicks = seekTargetTicks;
                var seekStartedAt = Stopwatch.StartNew();
                await _orchestrator.SeekAsync(seekTargetTicks);
                position.SeekOperationDurationMs = seekStartedAt.Elapsed.TotalMilliseconds;
                if (await WaitForQualityRunSeekPresentationAsync(seekTargetTicks, shortDelay))
                {
                    position.SeekRecoveryDurationMs = seekStartedAt.Elapsed.TotalMilliseconds;
                }
                var actualPositionTicks = GetCurrentPositionTicks();
                position.ActualPositionTicks = actualPositionTicks;
                position.SeekPositionErrorMs =
                    Math.Abs(actualPositionTicks - seekTargetTicks) / 10000.0;
                AddQualityRunLifecycleEvent(
                    lifecycle,
                    "seek",
                    "success",
                    "app-hosted quality-run seek completed after runtime evidence capture");
            }
            else
            {
                position.ActualPositionTicks = GetCurrentPositionTicks();
                AddQualityRunLifecycleEvent(
                    lifecycle,
                    "seek",
                    "skipped",
                    "app-hosted quality-run skipped seek because playback was not seekable");
            }
        }

        private async Task<bool> WaitForQualityRunSeekPresentationAsync(
            long seekTargetTicks,
            TimeSpan timeout)
        {
            var deadline = DateTimeOffset.UtcNow + timeout;
            do
            {
                if (_backend is IPlaybackQualityMetricsProvider provider &&
                    provider.TryGetQualityMetrics(out var metrics) &&
                    metrics?.FirstPresentedPositionTicks is long firstPresentedPositionTicks &&
                    Math.Abs(firstPresentedPositionTicks - seekTargetTicks) <= TimeSpan.FromSeconds(2).Ticks)
                {
                    return true;
                }

                await Task.Delay(TimeSpan.FromMilliseconds(25));
            }
            while (DateTimeOffset.UtcNow < deadline);

            return false;
        }

        private async Task StopQualityRunPlaybackAsync(PlaybackQualityLifecycle lifecycle)
        {
            await _orchestrator.StopAsync();
            AddQualityRunLifecycleEvent(
                lifecycle,
                "stop",
                "success",
                "app-hosted quality-run stopped playback");
        }

        private static void EnrichQualityRunTimelineEvidence(
            PlaybackQualityPosition position,
            IPlaybackQualityMetricsProvider? metricsProvider)
        {
            if (!position.SeekTargetPositionTicks.HasValue ||
                metricsProvider == null ||
                !metricsProvider.TryGetQualityMetrics(out var metrics) ||
                metrics == null)
            {
                return;
            }

            position.SeekDemuxTargetTicks = metrics.SeekDemuxTargetTicks;
            position.FirstPresentedPositionTicks = metrics.FirstPresentedPositionTicks;
            if (metrics.SeekRecoveryDurationMs.HasValue)
            {
                position.SeekRecoveryDurationMs = metrics.SeekRecoveryDurationMs;
            }
            position.SeekLockWaitDurationMs = metrics.SeekLockWaitDurationMs;
            position.SeekExecutionDurationMs = metrics.SeekExecutionDurationMs;
            position.SeekQuiesceDurationMs = metrics.SeekQuiesceDurationMs;
            position.SeekReplayPreparationDurationMs = metrics.SeekReplayPreparationDurationMs;
            position.SeekStateResetDurationMs = metrics.SeekStateResetDurationMs;
            position.SeekMediaRepositionDurationMs = metrics.SeekMediaRepositionDurationMs;
            position.SeekDependentDecoderFlushDurationMs = metrics.SeekDependentDecoderFlushDurationMs;
            position.SeekPrerollRenderDurationMs = metrics.SeekPrerollRenderDurationMs;
            position.SeekWorkerRestartDurationMs = metrics.SeekWorkerRestartDurationMs;
            position.SeekPacketCacheEnabled = metrics.SeekPacketCacheEnabled;
            position.SeekPacketCacheHit = metrics.SeekPacketCacheHit;
            position.SeekPacketCachePacketCount = metrics.SeekPacketCachePacketCount;
            position.SeekPacketCacheBytes = metrics.SeekPacketCacheBytes;
            position.SeekPacketCacheWindowDurationTicks = metrics.SeekPacketCacheWindowDurationTicks;
            position.SeekFallbackReason = string.IsNullOrWhiteSpace(metrics.SeekFallbackReason)
                ? "none"
                : metrics.SeekFallbackReason;
            if (metrics.FirstPresentedPositionTicks.HasValue)
            {
                position.ActualPositionTicks = metrics.FirstPresentedPositionTicks;
                position.SeekPositionErrorMs = Math.Abs(
                    metrics.FirstPresentedPositionTicks.Value - position.SeekTargetPositionTicks.Value) / 10000.0;
            }

            position.PostSeekPositionTicks = metrics.VideoPositionTicks;
            position.PostSeekAdvanced =
                metrics.FirstPresentedPositionTicks.HasValue &&
                metrics.VideoPositionTicks > metrics.FirstPresentedPositionTicks.Value;
        }

        private static TimeSpan GetQualityRunProbeDelay(TimeSpan duration, double ratio)
        {
            var milliseconds = Math.Max(250, Math.Min(1500, duration.TotalMilliseconds * ratio));
            return TimeSpan.FromMilliseconds(milliseconds);
        }

        private void AddQualityRunLifecycleEvent(
            PlaybackQualityLifecycle lifecycle,
            string operation,
            string status,
            string message)
        {
            lifecycle.Events.Add(new PlaybackQualityLifecycleEvent
            {
                Operation = operation,
                Status = status,
                State = _orchestrator.State.ToString(),
                PositionTicks = GetCurrentPositionTicks(),
                Message = message
            });
        }

        private static QualityRunEvidence CaptureQualityRunEvidence(
            IPlaybackBackend backend,
            PlaybackDescriptor descriptor)
        {
            var diagnostics = backend as IPlaybackBackendDiagnostics;
            var capturedDiagnostics = diagnostics == null
                ? null
                : new CapturedPlaybackBackendDiagnostics(
                    diagnostics.Capabilities,
                    CreateQualityRunDisplayStatus(diagnostics.DisplayStatus, descriptor));
            var metricsProvider = backend as IPlaybackQualityMetricsProvider;
            var capturedMetricsProvider = metricsProvider == null
                ? null
                : CapturedPlaybackQualityMetricsProvider.Capture(metricsProvider);

            return new QualityRunEvidence(capturedDiagnostics, capturedMetricsProvider);
        }

        private static PlaybackDisplayStatus CreateQualityRunDisplayStatus(
            PlaybackDisplayStatus status,
            PlaybackDescriptor descriptor)
        {
            var refreshRateHz = status.RefreshRateHz;
            if (refreshRateHz <= 0.0)
            {
                refreshRateHz = PlaybackRefreshRatePolicy.SelectSoftwareOnlyRefreshRateSnapshot(
                    descriptor.MediaSource.VideoFrameRate);
            }

            if (refreshRateHz <= 0.0)
            {
                return status;
            }

            var message = status.Message ?? "";
            if (status.RefreshRateHz <= 0.0)
            {
                message = string.IsNullOrWhiteSpace(message)
                    ? "Display refresh rate uses software-only cadence estimate."
                    : message + " Display refresh rate uses software-only cadence estimate.";
            }

            return new PlaybackDisplayStatus(
                status.HdrStatus,
                status.IsHdrDisplayAvailable,
                status.IsHdrOutputActive,
                message,
                status.SwapChainFormat,
                status.SwapChainColorSpace,
                status.IsTenBitSwapChain,
                status.IsVideoProcessorColorSpaceValidated,
                status.VideoProcessorInputColorSpace,
                status.VideoProcessorOutputColorSpace,
                status.VideoProcessorConversionStatus,
                refreshRateHz);
        }

        private sealed class QualityRunEvidence
        {
            public QualityRunEvidence(
                IPlaybackBackendDiagnostics? diagnostics,
                IPlaybackQualityMetricsProvider? metricsProvider)
            {
                Diagnostics = diagnostics;
                MetricsProvider = metricsProvider;
            }

            public IPlaybackBackendDiagnostics? Diagnostics { get; }

            public IPlaybackQualityMetricsProvider? MetricsProvider { get; }
        }

        private sealed class CapturedPlaybackBackendDiagnostics : IPlaybackBackendDiagnostics
        {
            public CapturedPlaybackBackendDiagnostics(
                PlaybackBackendCapabilities capabilities,
                PlaybackDisplayStatus displayStatus)
            {
                Capabilities = capabilities;
                DisplayStatus = displayStatus;
            }

            public PlaybackBackendCapabilities Capabilities { get; }

            public PlaybackDisplayStatus DisplayStatus { get; }
        }

        private sealed class CapturedPlaybackQualityMetricsProvider :
            IPlaybackQualityMetricsProvider,
            IPlaybackQualityMetricsProviderIdentity
        {
            private readonly bool _hasMetrics;
            private readonly PlaybackQualityMetricsSnapshot _metrics;

            private CapturedPlaybackQualityMetricsProvider(
                string providerId,
                bool hasMetrics,
                PlaybackQualityMetricsSnapshot metrics)
            {
                PlaybackQualityMetricsProviderId = providerId;
                _hasMetrics = hasMetrics;
                _metrics = metrics;
            }

            public string PlaybackQualityMetricsProviderId { get; }

            public static CapturedPlaybackQualityMetricsProvider Capture(
                IPlaybackQualityMetricsProvider provider)
            {
                var providerId = "captured";
                if (provider is IPlaybackQualityMetricsProviderIdentity identity &&
                    !string.IsNullOrWhiteSpace(identity.PlaybackQualityMetricsProviderId))
                {
                    providerId = identity.PlaybackQualityMetricsProviderId;
                }

                var hasMetrics = provider.TryGetQualityMetrics(out var metrics);
                if (metrics == null)
                {
                    metrics = new PlaybackQualityMetricsSnapshot();
                }

                return new CapturedPlaybackQualityMetricsProvider(
                    providerId,
                    hasMetrics,
                    Clone(metrics));
            }

            public bool TryGetQualityMetrics(out PlaybackQualityMetricsSnapshot metrics)
            {
                metrics = Clone(_metrics);
                return _hasMetrics;
            }

            private static PlaybackQualityMetricsSnapshot Clone(PlaybackQualityMetricsSnapshot source)
            {
                return new PlaybackQualityMetricsSnapshot
                {
                    ObservedVideoSourceAvailable = source.ObservedVideoSourceAvailable,
                    ObservedVideoCodec = source.ObservedVideoCodec,
                    ObservedVideoWidth = source.ObservedVideoWidth,
                    ObservedVideoHeight = source.ObservedVideoHeight,
                    ObservedVideoFrameRate = source.ObservedVideoFrameRate,
                    ObservedVideoRange = source.ObservedVideoRange,
                    ObservedColorPrimaries = source.ObservedColorPrimaries,
                    ObservedColorTransfer = source.ObservedColorTransfer,
                    ObservedColorSpace = source.ObservedColorSpace,
                    ObservedHdrKind = source.ObservedHdrKind,
                    ObservedIsDolbyVision = source.ObservedIsDolbyVision,
                    ObservedDolbyVisionProfile = source.ObservedDolbyVisionProfile,
                    ObservedDolbyVisionCompatibilityId = source.ObservedDolbyVisionCompatibilityId,
                    ObservedHasHdr10BaseLayer = source.ObservedHasHdr10BaseLayer,
                    ObservedHasHlgBaseLayer = source.ObservedHasHlgBaseLayer,
                    RenderPasses = source.RenderPasses,
                    DecodedVideoFrames = source.DecodedVideoFrames,
                    HardwareDecodedVideoFrames = source.HardwareDecodedVideoFrames,
                    SoftwareDecodedVideoFrames = source.SoftwareDecodedVideoFrames,
                    RenderedVideoFrames = source.RenderedVideoFrames,
                    SubmittedAudioFrames = source.SubmittedAudioFrames,
                    SelectedAudioStreamIndex = source.SelectedAudioStreamIndex,
                    SubtitleDecodedCueCount = source.SubtitleDecodedCueCount,
                    SubtitleCueRenderCount = source.SubtitleCueRenderCount,
                    SelectedSubtitleStreamIndex = source.SelectedSubtitleStreamIndex,
                    DroppedVideoFrames = source.DroppedVideoFrames,
                    SeekPrerollDroppedFrames = source.SeekPrerollDroppedFrames,
                    VideoAheadWaitCount = source.VideoAheadWaitCount,
                    AudioAheadWaitCount = source.AudioAheadWaitCount,
                    VideoClockWaitCount = source.VideoClockWaitCount,
                    VideoStarvedPasses = source.VideoStarvedPasses,
                    AudioStarvedPasses = source.AudioStarvedPasses,
                    QueuedAudioBuffers = source.QueuedAudioBuffers,
                    AudioClockTicks = source.AudioClockTicks,
                    VideoPositionTicks = source.VideoPositionTicks,
                    NativeGraphOpenDurationMs = source.NativeGraphOpenDurationMs,
                    FfmpegOpenInputDurationMs = source.FfmpegOpenInputDurationMs,
                    FfmpegStreamInfoDurationMs = source.FfmpegStreamInfoDurationMs,
                    FfmpegOpenInputBytesRead = source.FfmpegOpenInputBytesRead,
                    FfmpegStreamInfoBytesRead = source.FfmpegStreamInfoBytesRead,
                    NativeStartupSeekBytesRead = source.NativeStartupSeekBytesRead,
                    NativeFirstFrameTransportBytesRead = source.NativeFirstFrameTransportBytesRead,
                    StartupTransportProvider = source.StartupTransportProvider,
                    StartupTransportCallEvidenceAvailable = source.StartupTransportCallEvidenceAvailable,
                    FfmpegOpenInputTransportCalls = new PlaybackQualityTransportCallSnapshot
                    {
                        Provider = source.FfmpegOpenInputTransportCalls.Provider,
                        EvidenceAvailable = source.FfmpegOpenInputTransportCalls.EvidenceAvailable,
                        ReadCalls = source.FfmpegOpenInputTransportCalls.ReadCalls,
                        SeekCalls = source.FfmpegOpenInputTransportCalls.SeekCalls,
                        ReadWaitMs = source.FfmpegOpenInputTransportCalls.ReadWaitMs,
                        SeekWaitMs = source.FfmpegOpenInputTransportCalls.SeekWaitMs,
                        SeekDistanceBytes = source.FfmpegOpenInputTransportCalls.SeekDistanceBytes
                    },
                    FfmpegStreamInfoTransportCalls = new PlaybackQualityTransportCallSnapshot
                    {
                        Provider = source.FfmpegStreamInfoTransportCalls.Provider,
                        EvidenceAvailable = source.FfmpegStreamInfoTransportCalls.EvidenceAvailable,
                        ReadCalls = source.FfmpegStreamInfoTransportCalls.ReadCalls,
                        SeekCalls = source.FfmpegStreamInfoTransportCalls.SeekCalls,
                        ReadWaitMs = source.FfmpegStreamInfoTransportCalls.ReadWaitMs,
                        SeekWaitMs = source.FfmpegStreamInfoTransportCalls.SeekWaitMs,
                        SeekDistanceBytes = source.FfmpegStreamInfoTransportCalls.SeekDistanceBytes
                    },
                    NativeStartupSeekTransportCalls = new PlaybackQualityTransportCallSnapshot
                    {
                        Provider = source.NativeStartupSeekTransportCalls.Provider,
                        EvidenceAvailable = source.NativeStartupSeekTransportCalls.EvidenceAvailable,
                        ReadCalls = source.NativeStartupSeekTransportCalls.ReadCalls,
                        SeekCalls = source.NativeStartupSeekTransportCalls.SeekCalls,
                        ReadWaitMs = source.NativeStartupSeekTransportCalls.ReadWaitMs,
                        SeekWaitMs = source.NativeStartupSeekTransportCalls.SeekWaitMs,
                        SeekDistanceBytes = source.NativeStartupSeekTransportCalls.SeekDistanceBytes
                    },
                    NativeFirstFrameTransportCalls = new PlaybackQualityTransportCallSnapshot
                    {
                        Provider = source.NativeFirstFrameTransportCalls.Provider,
                        EvidenceAvailable = source.NativeFirstFrameTransportCalls.EvidenceAvailable,
                        ReadCalls = source.NativeFirstFrameTransportCalls.ReadCalls,
                        SeekCalls = source.NativeFirstFrameTransportCalls.SeekCalls,
                        ReadWaitMs = source.NativeFirstFrameTransportCalls.ReadWaitMs,
                        SeekWaitMs = source.NativeFirstFrameTransportCalls.SeekWaitMs,
                        SeekDistanceBytes = source.NativeFirstFrameTransportCalls.SeekDistanceBytes
                    },
                    NativeStartupSeekDurationMs = source.NativeStartupSeekDurationMs,
                    NativeFirstFrameDurationMs = source.NativeFirstFrameDurationMs,
                    NativeFirstFrameDemuxReadDurationMs = source.NativeFirstFrameDemuxReadDurationMs,
                    NativeFirstFramePresentDurationMs = source.NativeFirstFramePresentDurationMs,
                    NativeFirstFrameDemuxPacketCount = source.NativeFirstFrameDemuxPacketCount,
                    NativeFirstFrameDemuxBytes = source.NativeFirstFrameDemuxBytes,
                    PlaybackDemuxReadDurationMs = source.PlaybackDemuxReadDurationMs,
                    PlaybackDemuxPacketCount = source.PlaybackDemuxPacketCount,
                    PlaybackDemuxBytes = source.PlaybackDemuxBytes,
                    PlaybackTransportCalls = new PlaybackQualityTransportCallSnapshot
                    {
                        Provider = source.PlaybackTransportCalls.Provider,
                        EvidenceAvailable = source.PlaybackTransportCalls.EvidenceAvailable,
                        ReadCalls = source.PlaybackTransportCalls.ReadCalls,
                        SeekCalls = source.PlaybackTransportCalls.SeekCalls,
                        ReadWaitMs = source.PlaybackTransportCalls.ReadWaitMs,
                        SeekWaitMs = source.PlaybackTransportCalls.SeekWaitMs,
                        SeekDistanceBytes = source.PlaybackTransportCalls.SeekDistanceBytes
                    },
                    ReadErrorCount = source.ReadErrorCount,
                    ReadRetryCount = source.ReadRetryCount,
                    ReadRecoveryCount = source.ReadRecoveryCount,
                    MaxConsecutiveReadErrors = source.MaxConsecutiveReadErrors,
                    LastReadErrorCode = source.LastReadErrorCode,
                    FatalReadErrorCode = source.FatalReadErrorCode,
                    LastReadRecoveryDurationMs = source.LastReadRecoveryDurationMs,
                    ContainerStartTimeTicks = source.ContainerStartTimeTicks,
                    VideoStreamStartTimeTicks = source.VideoStreamStartTimeTicks,
                    SeekDemuxTargetTicks = source.SeekDemuxTargetTicks,
                    FirstPresentedPositionTicks = source.FirstPresentedPositionTicks,
                    SeekRecoveryDurationMs = source.SeekRecoveryDurationMs,
                    SeekLockWaitDurationMs = source.SeekLockWaitDurationMs,
                    SeekExecutionDurationMs = source.SeekExecutionDurationMs,
                    SeekQuiesceDurationMs = source.SeekQuiesceDurationMs,
                    SeekReplayPreparationDurationMs = source.SeekReplayPreparationDurationMs,
                    SeekStateResetDurationMs = source.SeekStateResetDurationMs,
                    SeekMediaRepositionDurationMs = source.SeekMediaRepositionDurationMs,
                    SeekDependentDecoderFlushDurationMs = source.SeekDependentDecoderFlushDurationMs,
                    SeekPrerollRenderDurationMs = source.SeekPrerollRenderDurationMs,
                    SeekWorkerRestartDurationMs = source.SeekWorkerRestartDurationMs,
                    SeekPacketCacheEnabled = source.SeekPacketCacheEnabled,
                    SeekPacketCacheHit = source.SeekPacketCacheHit,
                    SeekPacketCachePacketCount = source.SeekPacketCachePacketCount,
                    SeekPacketCacheBytes = source.SeekPacketCacheBytes,
                    SeekPacketCacheWindowDurationTicks = source.SeekPacketCacheWindowDurationTicks,
                    SeekFallbackReason = source.SeekFallbackReason,
                    RenderIntervalMsP05 = source.RenderIntervalMsP05,
                    RenderIntervalMsP50 = source.RenderIntervalMsP50,
                    RenderIntervalMsP95 = source.RenderIntervalMsP95,
                    RenderIntervalMsP99 = source.RenderIntervalMsP99,
                    MinFrameGapMs = source.MinFrameGapMs,
                    MaxFrameGapMs = source.MaxFrameGapMs,
                    RenderIntervalSampleCount = source.RenderIntervalSampleCount,
                    RenderIntervalOverExpected2MsCount = source.RenderIntervalOverExpected2MsCount,
                    RenderIntervalOverExpected4MsCount = source.RenderIntervalOverExpected4MsCount,
                    RenderIntervalUnderExpected2MsCount = source.RenderIntervalUnderExpected2MsCount,
                    RenderIntervalUnderExpected4MsCount = source.RenderIntervalUnderExpected4MsCount,
                    RenderIntervalAfterAudioAheadWaitSampleCount = source.RenderIntervalAfterAudioAheadWaitSampleCount,
                    RenderIntervalAfterAudioAheadWaitMsP95 = source.RenderIntervalAfterAudioAheadWaitMsP95,
                    RenderIntervalAfterAudioAheadWaitMsP99 = source.RenderIntervalAfterAudioAheadWaitMsP99,
                    RenderIntervalAfterAudioAheadWaitMsMax = source.RenderIntervalAfterAudioAheadWaitMsMax,
                    AudioAheadWaitEndToPresentSampleCount = source.AudioAheadWaitEndToPresentSampleCount,
                    AudioAheadWaitEndToPresentMsP50 = source.AudioAheadWaitEndToPresentMsP50,
                    AudioAheadWaitEndToPresentMsP95 = source.AudioAheadWaitEndToPresentMsP95,
                    AudioAheadWaitEndToPresentMsP99 = source.AudioAheadWaitEndToPresentMsP99,
                    AudioAheadWaitEndToPresentMsMax = source.AudioAheadWaitEndToPresentMsMax,
                    RenderIntervalAfterNonAudioWaitSampleCount = source.RenderIntervalAfterNonAudioWaitSampleCount,
                    RenderIntervalAfterNonAudioWaitMsP95 = source.RenderIntervalAfterNonAudioWaitMsP95,
                    RenderIntervalAfterNonAudioWaitMsP99 = source.RenderIntervalAfterNonAudioWaitMsP99,
                    RenderIntervalAfterNonAudioWaitMsMax = source.RenderIntervalAfterNonAudioWaitMsMax,
                    PresentDurationMsP50 = source.PresentDurationMsP50,
                    PresentDurationMsP95 = source.PresentDurationMsP95,
                    PresentDurationMsP99 = source.PresentDurationMsP99,
                    PresentDurationMsMax = source.PresentDurationMsMax,
                    VideoDecodeDurationMsP50 = source.VideoDecodeDurationMsP50,
                    VideoDecodeDurationMsP95 = source.VideoDecodeDurationMsP95,
                    VideoDecodeDurationMsP99 = source.VideoDecodeDurationMsP99,
                    VideoDecodeDurationMsMax = source.VideoDecodeDurationMsMax,
                    VideoDecodeDeviceMode = source.VideoDecodeDeviceMode,
                    VideoDecodeSynchronizationMode = source.VideoDecodeSynchronizationMode,
                    VideoDecodeWorkerActive = source.VideoDecodeWorkerActive,
                    VideoDecodeQueueCapacity = source.VideoDecodeQueueCapacity,
                    VideoDecodeQueueMaxDepth = source.VideoDecodeQueueMaxDepth,
                    VideoDecodeQueueProducerWaitCount = source.VideoDecodeQueueProducerWaitCount,
                    VideoDecodePacketReadDurationMsP50 = source.VideoDecodePacketReadDurationMsP50,
                    VideoDecodePacketReadDurationMsP95 = source.VideoDecodePacketReadDurationMsP95,
                    VideoDecodeSendPacketDurationMsP50 = source.VideoDecodeSendPacketDurationMsP50,
                    VideoDecodeSendPacketDurationMsP95 = source.VideoDecodeSendPacketDurationMsP95,
                    VideoDecodeReceiveFrameDurationMsP50 = source.VideoDecodeReceiveFrameDurationMsP50,
                    VideoDecodeReceiveFrameDurationMsP95 = source.VideoDecodeReceiveFrameDurationMsP95,
                    VideoDecodeFrameMaterializeDurationMsP50 = source.VideoDecodeFrameMaterializeDurationMsP50,
                    VideoDecodeFrameMaterializeDurationMsP95 = source.VideoDecodeFrameMaterializeDurationMsP95,
                    VideoRenderDurationMsP50 = source.VideoRenderDurationMsP50,
                    VideoRenderDurationMsP95 = source.VideoRenderDurationMsP95,
                    VideoRenderDurationMsP99 = source.VideoRenderDurationMsP99,
                    VideoRenderDurationMsMax = source.VideoRenderDurationMsMax,
                    VideoRenderDirectCopyFrameCount = source.VideoRenderDirectCopyFrameCount,
                    VideoRenderVideoProcessorFrameCount = source.VideoRenderVideoProcessorFrameCount,
                    VideoRenderBgraFrameCount = source.VideoRenderBgraFrameCount,
                    VideoRenderPostProcessFrameCount = source.VideoRenderPostProcessFrameCount,
                    VideoProcessorSetupCpuSampleCount = source.VideoProcessorSetupCpuSampleCount,
                    VideoProcessorSetupCpuDurationMsP50 = source.VideoProcessorSetupCpuDurationMsP50,
                    VideoProcessorSetupCpuDurationMsP95 = source.VideoProcessorSetupCpuDurationMsP95,
                    VideoProcessorSetupCpuDurationMsP99 = source.VideoProcessorSetupCpuDurationMsP99,
                    VideoProcessorSetupCpuDurationMsMax = source.VideoProcessorSetupCpuDurationMsMax,
                    VideoProcessorViewTargetCpuSampleCount = source.VideoProcessorViewTargetCpuSampleCount,
                    VideoProcessorViewTargetCpuDurationMsP50 = source.VideoProcessorViewTargetCpuDurationMsP50,
                    VideoProcessorViewTargetCpuDurationMsP95 = source.VideoProcessorViewTargetCpuDurationMsP95,
                    VideoProcessorViewTargetCpuDurationMsP99 = source.VideoProcessorViewTargetCpuDurationMsP99,
                    VideoProcessorViewTargetCpuDurationMsMax = source.VideoProcessorViewTargetCpuDurationMsMax,
                    VideoProcessorClearCpuSampleCount = source.VideoProcessorClearCpuSampleCount,
                    VideoProcessorClearCpuDurationMsP50 = source.VideoProcessorClearCpuDurationMsP50,
                    VideoProcessorClearCpuDurationMsP95 = source.VideoProcessorClearCpuDurationMsP95,
                    VideoProcessorClearCpuDurationMsP99 = source.VideoProcessorClearCpuDurationMsP99,
                    VideoProcessorClearCpuDurationMsMax = source.VideoProcessorClearCpuDurationMsMax,
                    VideoProcessorBltCpuSampleCount = source.VideoProcessorBltCpuSampleCount,
                    VideoProcessorBltCpuDurationMsP50 = source.VideoProcessorBltCpuDurationMsP50,
                    VideoProcessorBltCpuDurationMsP95 = source.VideoProcessorBltCpuDurationMsP95,
                    VideoProcessorBltCpuDurationMsP99 = source.VideoProcessorBltCpuDurationMsP99,
                    VideoProcessorBltCpuDurationMsMax = source.VideoProcessorBltCpuDurationMsMax,
                    VideoProcessorPostProcessCpuSampleCount = source.VideoProcessorPostProcessCpuSampleCount,
                    VideoProcessorPostProcessCpuDurationMsP50 = source.VideoProcessorPostProcessCpuDurationMsP50,
                    VideoProcessorPostProcessCpuDurationMsP95 = source.VideoProcessorPostProcessCpuDurationMsP95,
                    VideoProcessorPostProcessCpuDurationMsP99 = source.VideoProcessorPostProcessCpuDurationMsP99,
                    VideoProcessorPostProcessCpuDurationMsMax = source.VideoProcessorPostProcessCpuDurationMsMax,
                    AudioAheadWaitDurationMsP50 = source.AudioAheadWaitDurationMsP50,
                    AudioAheadWaitDurationMsP95 = source.AudioAheadWaitDurationMsP95,
                    AudioAheadWaitDurationMsP99 = source.AudioAheadWaitDurationMsP99,
                    AudioAheadWaitDurationMsMax = source.AudioAheadWaitDurationMsMax,
                    AudioAheadWaitTargetMsP50 = source.AudioAheadWaitTargetMsP50,
                    AudioAheadWaitTargetMsP95 = source.AudioAheadWaitTargetMsP95,
                    AudioAheadWaitTargetMsP99 = source.AudioAheadWaitTargetMsP99,
                    AudioAheadWaitTargetMsMax = source.AudioAheadWaitTargetMsMax,
                    AudioAheadWaitOversleepMsP50 = source.AudioAheadWaitOversleepMsP50,
                    AudioAheadWaitOversleepMsP95 = source.AudioAheadWaitOversleepMsP95,
                    AudioAheadWaitOversleepMsP99 = source.AudioAheadWaitOversleepMsP99,
                    AudioAheadWaitOversleepMsMax = source.AudioAheadWaitOversleepMsMax,
                    AudioAheadWaitFinalDeltaAbsMsP50 = source.AudioAheadWaitFinalDeltaAbsMsP50,
                    AudioAheadWaitFinalDeltaAbsMsP95 = source.AudioAheadWaitFinalDeltaAbsMsP95,
                    AudioAheadWaitFinalDeltaAbsMsP99 = source.AudioAheadWaitFinalDeltaAbsMsP99,
                    AudioAheadWaitFinalDeltaAbsMsMax = source.AudioAheadWaitFinalDeltaAbsMsMax,
                    AudioAheadWaitEpisodeCount = source.AudioAheadWaitEpisodeCount,
                    AudioAheadWaitPassesPerEpisodeP50 = source.AudioAheadWaitPassesPerEpisodeP50,
                    AudioAheadWaitPassesPerEpisodeP95 = source.AudioAheadWaitPassesPerEpisodeP95,
                    AudioAheadWaitPassesPerEpisodeP99 = source.AudioAheadWaitPassesPerEpisodeP99,
                    AudioAheadWaitPassesPerEpisodeMax = source.AudioAheadWaitPassesPerEpisodeMax,
                    AudioAheadWaitPassDurationMsP50 = source.AudioAheadWaitPassDurationMsP50,
                    AudioAheadWaitPassDurationMsP95 = source.AudioAheadWaitPassDurationMsP95,
                    AudioAheadWaitPassDurationMsP99 = source.AudioAheadWaitPassDurationMsP99,
                    AudioAheadWaitPassDurationMsMax = source.AudioAheadWaitPassDurationMsMax,
                    AudioAheadWaitPassTargetMsP50 = source.AudioAheadWaitPassTargetMsP50,
                    AudioAheadWaitPassTargetMsP95 = source.AudioAheadWaitPassTargetMsP95,
                    AudioAheadWaitPassTargetMsP99 = source.AudioAheadWaitPassTargetMsP99,
                    AudioAheadWaitPassTargetMsMax = source.AudioAheadWaitPassTargetMsMax,
                    AudioAheadWaitPassOversleepMsP50 = source.AudioAheadWaitPassOversleepMsP50,
                    AudioAheadWaitPassOversleepMsP95 = source.AudioAheadWaitPassOversleepMsP95,
                    AudioAheadWaitPassOversleepMsP99 = source.AudioAheadWaitPassOversleepMsP99,
                    AudioAheadWaitPassOversleepMsMax = source.AudioAheadWaitPassOversleepMsMax,
                    FramePacingSourceFrameRate = source.FramePacingSourceFrameRate,
                    LateFrameDropToleranceMs = source.LateFrameDropToleranceMs,
                    AudioVideoDriftMsP50 = source.AudioVideoDriftMsP50,
                    AudioVideoDriftMsP95 = source.AudioVideoDriftMsP95,
                    AudioVideoDriftMsP99 = source.AudioVideoDriftMsP99,
                    AudioVideoDriftMsMax = source.AudioVideoDriftMsMax,
                    LastInteractionScenario = source.LastInteractionScenario,
                    LastInteractionSequence = source.LastInteractionSequence,
                    LastInteractionLockWaitDurationMs = source.LastInteractionLockWaitDurationMs,
                    LastInteractionExecutionDurationMs = source.LastInteractionExecutionDurationMs,
                    LastInteractionQuiesceDurationMs = source.LastInteractionQuiesceDurationMs,
                    LastInteractionSeekDurationMs = source.LastInteractionSeekDurationMs,
                    LastInteractionDecoderOpenDurationMs = source.LastInteractionDecoderOpenDurationMs,
                    LastInteractionRendererOpenDurationMs = source.LastInteractionRendererOpenDurationMs,
                    LastInteractionPacketCacheHit = source.LastInteractionPacketCacheHit,
                    LastInteractionPacketCacheEnabled = source.LastInteractionPacketCacheEnabled,
                    LastInteractionPacketCachePacketCount = source.LastInteractionPacketCachePacketCount,
                    LastInteractionPacketCacheBytes = source.LastInteractionPacketCacheBytes,
                    LastInteractionPacketCacheWindowDurationTicks = source.LastInteractionPacketCacheWindowDurationTicks
                };
            }
        }

        private static async Task<string> WriteQualityRunReportAsync(
            string runId,
            PlaybackQualityRunResult result)
        {
            var reportRelativePath = PlaybackQualityCapturedReportPath.GetReportRelativePath(runId);
            var qualityRunFolder = await ApplicationData.Current.LocalFolder.CreateFolderAsync(
                "quality-run",
                CreationCollisionOption.OpenIfExists);
            var capturedFolder = await qualityRunFolder.CreateFolderAsync(
                "captured",
                CreationCollisionOption.OpenIfExists);
            var folder = await EnsureQualityRunFolderPathAsync(capturedFolder, reportRelativePath);
            var fileName = GetQualityRunFileName(reportRelativePath);
            var file = await folder.CreateFileAsync(
                fileName,
                CreationCollisionOption.ReplaceExisting);

            await FileIO.WriteTextAsync(file, PlaybackQualityReportSerializer.Serialize(result));
            return "quality-run/captured/" + reportRelativePath;
        }

        private async Task WriteQualityRunErrorReportAsync(Exception exception)
        {
            var request = _launchRequest;
            if (request == null || !request.IsQualityRun)
            {
                return;
            }

            try
            {
                var referenceCase = PlaybackQualityCaptureReferenceCaseFactory.Create(
                    request.QualityRunId,
                    request.ItemId,
                    request.MediaSourceId,
                    request.StartPositionTicks,
                    request.ForceSdrOutput,
                    request.QualityExpected,
                    request.QualityScenario,
                    seekTargetPositionTicks: request.QualitySeekTargetPositionTicks,
                    uri: request.QualitySourceLocator);
                var result = PlaybackQualityRuntimeEvidenceCollector.ComposeErrorRunResult(
                    referenceCase,
                    new PlaybackQualityError
                    {
                        Code = "app-hosted-quality-run.playback-command-failed",
                        Message = exception.Message ?? "",
                        Operation = "quality-run-open",
                        ExceptionType = exception.GetType().FullName ?? exception.GetType().Name,
                        FailureClass = "needs human confirmation",
                        FailureArea = "error-handling",
                        IsTerminal = true,
                        IsRetriable = false
                    },
                    new PlaybackQualityEnvironment
                    {
                        CollectorVersion = "app-hosted-quality-run-v0.1",
                        PlayerCoreVersion = "NoiraPlayer.Core",
                        SourceRevision = request.QualitySourceRevision,
                        BuildConfiguration = "Debug"
                    },
                    CreateAppHostedExecutionEvidence(
                        referenceCase,
                        request.QualityCommandReceivedAtUtc,
                        PlaybackQualityExecutionStatus.Failed,
                        _orchestrator.CurrentDescriptor != null,
                        request.QualityRunDurationSeconds * 1000.0,
                        observedSampleWallClockDurationMs: 0,
                        metricsProvider: null));
                var relativePath = await WriteQualityRunReportAsync(request.QualityRunId, result);
                await WriteQualityRunCommandResultAsync("capture-error", relativePath);
            }
            catch (Exception writeException)
            {
                await PlaybackDiagnosticsLog.WriteLineAsync(
                    "QualityRun error report exception " +
                    writeException.GetType().FullName +
                    " " +
                    writeException.Message);
            }
        }

        private static PlaybackQualityExecutionEvidence CreateAppHostedExecutionEvidence(
            PlaybackQualityReferenceCase referenceCase,
            DateTimeOffset startedAt,
            string status,
            bool sourceOpened,
            double requestedSampleDurationMs,
            double observedSampleWallClockDurationMs,
            IPlaybackQualityMetricsProvider? metricsProvider)
        {
            var decodedVideoFrames = 0UL;
            var renderedVideoFrames = 0UL;
            if (metricsProvider != null &&
                metricsProvider.TryGetQualityMetrics(out var metrics) &&
                metrics != null)
            {
                decodedVideoFrames = metrics.DecodedVideoFrames;
                renderedVideoFrames = metrics.RenderedVideoFrames;
            }

            var decoderOpened = decodedVideoFrames > 0;
            var playbackSampleObserved = decoderOpened && renderedVideoFrames > 0;
            var locatorHash = PlaybackQualitySourceFingerprint.Compute(referenceCase.Uri);
            var sourceOpenAttempted =
                status == PlaybackQualityExecutionStatus.Completed || sourceOpened;

            return new PlaybackQualityExecutionEvidence
            {
                AttemptId = Guid.NewGuid().ToString("N"),
                Runner = "app-hosted",
                Scenario = referenceCase.ExecutionRequirement.Scenario,
                EvidenceLevel = PlaybackQualityEvidenceLevel.AppHosted,
                Status = status,
                SourceLocatorHash = locatorHash,
                OpenedSourceHash = "",
                StartedAtUtc = startedAt.ToString("O"),
                DurationMs = Math.Max(0, (DateTimeOffset.UtcNow - startedAt).TotalMilliseconds),
                RequestedSampleDurationMs = requestedSampleDurationMs,
                ObservedSampleWallClockDurationMs = observedSampleWallClockDurationMs,
                SourceOpenAttempted = sourceOpenAttempted,
                SourceOpened = sourceOpened,
                NativeGraphOpened = sourceOpened,
                DemuxStarted = sourceOpened,
                DecoderOpened = decoderOpened,
                PlaybackSampleObserved = playbackSampleObserved
            };
        }

        private static async Task<StorageFolder> EnsureQualityRunFolderPathAsync(
            StorageFolder root,
            string relativePath)
        {
            var folder = root;
            var segments = relativePath.Split('/');
            for (var index = 0; index < segments.Length - 1; index++)
            {
                folder = await folder.CreateFolderAsync(
                    segments[index],
                    CreationCollisionOption.OpenIfExists);
            }

            return folder;
        }

        private static string GetQualityRunFileName(string relativePath)
        {
            var segments = relativePath.Split('/');
            return segments[segments.Length - 1];
        }

        private static async Task WriteQualityRunCommandResultAsync(
            string status,
            string detail)
        {
            try
            {
                var file = await ApplicationData.Current.LocalFolder.CreateFileAsync(
                    "dev-command-result.txt",
                    CreationCollisionOption.ReplaceExisting);
                await FileIO.WriteTextAsync(file, status + Environment.NewLine + (detail ?? ""));
            }
            catch
            {
            }
        }

        #endif

#if DEBUG
        private static IReadOnlyList<EmbyMediaSource> ApplyForcedSdrOutputForDiagnostics(IReadOnlyList<EmbyMediaSource> sources)
        {
            return sources.Select(CloneForSdrOutputDiagnostics).ToList();
        }

        private static EmbyMediaSource CloneForSdrOutputDiagnostics(EmbyMediaSource source)
        {
            var clone = new EmbyMediaSource
            {
                Id = source.Id,
                Name = source.Name,
                Container = source.Container,
                Bitrate = source.Bitrate,
                Width = source.Width,
                Height = source.Height,
                HdrProfile = HdrPlaybackProfile.Sdr(),
                DirectStreamUrl = source.DirectStreamUrl,
                PlaySessionId = source.PlaySessionId
            };

            foreach (var stream in source.Streams)
            {
                clone.Streams.Add(stream);
            }

            return clone;
        }
#endif

        private static async Task LogXboxVideoCapabilitiesAsync()
        {
            try
            {
                var capabilities = new ProtectionCapabilities();
                await PlaybackDiagnosticsLog.WriteLineAsync(
                    "Xbox video capability hevcDecode=" +
                    QueryProtectionCapability(
                        capabilities,
                        "video/mp4;codecs=\"hvc1,mp4a\";features=\"decode-res-x=3840,decode-res-y=2160,decode-bitrate=20000,decode-fps=30,decode-bpc=10\""));
                await PlaybackDiagnosticsLog.WriteLineAsync(
                    "Xbox video capability hevc4kDisplay=" +
                    QueryProtectionCapability(
                        capabilities,
                        "video/mp4;codecs=\"hvc1,mp4a\";features=\"decode-res-x=3840,decode-res-y=2160,decode-bitrate=20000,decode-fps=30,decode-bpc=10,display-res-x=3840,display-res-y=2160,display-bpc=8\""));
                await PlaybackDiagnosticsLog.WriteLineAsync(
                    "Xbox video capability hevc4kHdr=" +
                    QueryProtectionCapability(
                        capabilities,
                        "video/mp4;codecs=\"hvc1,mp4a\";features=\"decode-res-x=3840,decode-res-y=2160,decode-bitrate=20000,decode-fps=30,decode-bpc=10,display-res-x=3840,display-res-y=2160,display-bpc=10,hdr=1\""));
                await PlaybackDiagnosticsLog.WriteLineAsync(
                    "Xbox video capability hdcp2=" +
                    QueryProtectionCapability(
                        capabilities,
                        "video/mp4;codecs=\"hvc1,mp4a\";features=\"hdcp=2\""));
            }
            catch (Exception ex)
            {
                await PlaybackDiagnosticsLog.WriteLineAsync(
                    "Xbox video capability exception " + ex.GetType().FullName + " " + ex.Message);
            }
        }

        private static ProtectionCapabilityResult QueryProtectionCapability(
            ProtectionCapabilities capabilities,
            string type)
        {
            return capabilities.IsTypeSupported(type, "com.microsoft.playready.hardware");
        }

        private async Task StopPlaybackAsync()
        {
            var stoppedRequest = _playback.CreateStoppedSessionRequest();
            await _orchestrator.StopAsync();
            _playback.QueuePlaybackStop(stoppedRequest);
            _progressTimer.Stop();
            _playback.Observe(0, confirmed: true);
            _durationTicks = 0;
            _fallbackDurationTicks = 0;
            _hasPlaybackContext = false;
            UpdateStatus(CorePlaybackState.Stopped);
            UpdateProgressSlider();
            UpdateControlStates();
            UpdateStreamControls();
            if (_infoVisible)
            {
                UpdateInfo();
            }
        }

        private async Task PausePlaybackAsync()
        {
            await _playback.PauseAsync();
        }

        internal async Task SuspendPlaybackAsync(DateTimeOffset deadline)
        {
            _suspended = true;
            _playback.SuspendRoute();
            CancelScrub();
            _progressTimer.Stop();
            if (_leaving) return;
            var budget = (deadline - DateTimeOffset.UtcNow).TotalMilliseconds - 250;
            var pause = PauseForSuspensionAsync();
            if (budget > 0) await Task.WhenAny(pause, Task.Delay((int)Math.Min(budget, 3000)));
        }

        private async Task PauseForSuspensionAsync()
        {
            try
            {
                if (!_replacingRoute && _orchestrator.State is CorePlaybackState.Playing or CorePlaybackState.Buffering)
                    await PausePlaybackAsync();
                await _playback.Pending;
            }
            catch (Exception error)
            {
                PlaybackDiagnosticsLog.WriteLine("Suspend pause failed " + error.GetType().Name);
            }
        }

        internal void ReturnFromSuspension()
        {
            _suspended = false;
            if (_leaving || _replacingRoute || !_hasPlaybackContext) return;
            _progressTimer.Start();
            UpdateStatus(_orchestrator.State);
            UpdateProgressSlider();
            ShowOverlay();
        }

        private async Task ResumePlaybackAsync()
        {
            await _playback.ResumeAsync();
        }

        private async Task RunPlaybackCommandAsync(Func<Task> command, bool opening = false, bool route = false)
        {
            if (route ? !await _playback.EnterRouteAsync() : !_playback.TryEnter(opening))
                return;

            _pendingEncodingReset = null;
            var cancellation = _playback.OpenToken;
            if (_nativeEngine != null) _nativeEngine.OpenCancellation = cancellation;
            _overlayIdle.Reset();
            try
            {
                UpdateStreamControlStates();
                PlaybackDiagnosticsLog.WriteLine("Playback command begin");
                if (!_leaving) await command();
                if (!_leaving && !cancellation.IsCancellationRequested && !_replacingRoute &&
                    _pendingEncodingReset is { } key && ActiveSubtitleKey() == key)
                {
                    try { _playbackPreferences.SaveSubtitleEncoding(key, SubtitleEncoding.Auto); }
                    catch (Exception error) { PlaybackDiagnosticsLog.WriteLine("Subtitle preference reset failed " + error.GetType().Name); }
                }
                PlaybackDiagnosticsLog.WriteLine("Playback command end");
            }
            catch (Exception) when (cancellation.IsCancellationRequested)
            {
                // Do not stop the committed stream during a cancelled network probe.
                // Drain an actual provisional open before the next owner touches the graph.
                if (!_leaving && (opening || _replacingRoute))
                {
                    _progressTimer.Stop();
                    try { await _orchestrator.StopAsync(); }
                    catch (Exception stopError)
                    {
                        PlaybackDiagnosticsLog.WriteLine("Interrupted open cleanup failed " + stopError.GetType().Name);
                    }
                    _hasPlaybackContext = false;
                    if (opening && !_replacingRoute) _retryAvailable = _playback.CanRetry;
                }
            }
            catch (Exception ex)
            {
                await PlaybackDiagnosticsLog.WriteLineAsync("Playback command exception " + ex.GetType().FullName);
#if DEBUG
                HarnessSession.Mark("command-failed " + ex.GetType().Name + " " + ex.HResult.ToString("X8"));
                await WriteQualityRunErrorReportAsync(ex);
#endif
                if (_leaving) return;
                _hasPlaybackContext = _orchestrator.CurrentDescriptor != null;
                UpdateStatus(CorePlaybackState.Failed, ex.Message);
                ShowOverlay();
                UpdateControlStates();
                UpdateStreamControlStates();
                if (_infoVisible)
                {
                    UpdateInfo();
                }
            }
            finally
            {
                _overlayIdle.Restart();
                _pendingEncodingReset = null;
                if (_nativeEngine != null) _nativeEngine.OpenCancellation = default;
                _playback.Exit();
                if (!_leaving && !cancellation.IsCancellationRequested)
                {
                    if (_retryAvailable)
                    {
                        UpdateStreamControls();
                        UpdateControlStates();
                    }
                    else UpdateStreamControlStates();
                }
                PlaybackDiagnosticsLog.WriteLine("Playback command finally");
            }
        }

        private static string GetLaunchRequestDisplayName(PlaybackLaunchRequest request)
        {
            if (!string.IsNullOrWhiteSpace(request.ItemId))
            {
                return request.ItemId;
            }

            if (!string.IsNullOrWhiteSpace(request.QualityRunId))
            {
                return request.QualityRunId;
            }

            return AppLanguage.Text("直连播放", "Direct Stream");
        }

        private static string GetDirectStreamQualityRunItemId(PlaybackLaunchRequest request)
        {
            if (!string.IsNullOrWhiteSpace(request.ItemId))
            {
                return request.ItemId;
            }

            if (!string.IsNullOrWhiteSpace(request.QualityRunId))
            {
                return request.QualityRunId;
            }

            return DemoItemId;
        }

        private static EmbyMediaSource CreateDirectStreamQualityRunSource(PlaybackLaunchRequest request)
        {
            var expected = request.QualityExpected;
            var frameRate = expected != null && expected.FrameRate > 0
                ? expected.FrameRate
                : 0;
            var sourceId = string.IsNullOrWhiteSpace(request.MediaSourceId)
                ? "direct-uri"
                : request.MediaSourceId;
            var source = new EmbyMediaSource
            {
                Id = sourceId,
                Name = "Direct Stream Quality Run",
                DirectStreamUrl = request.DirectStreamUrl,
                RunTimeTicks = request.RuntimeTicks,
                VideoFrameRate = frameRate,
                Width = expected == null ? 0 : expected.Width,
                Height = expected == null ? 0 : expected.Height,
                HdrProfile = CreateQualityRunHdrProfile(expected)
            };
            source.Streams.Add(new EmbyMediaStream
            {
                Index = 0,
                Kind = EmbyStreamKind.Video,
                Codec = expected == null ? "" : expected.Codec,
                DisplayTitle = "Direct stream quality run",
                VideoRange = expected == null ? "" : expected.VideoRange,
                ColorPrimaries = expected == null ? "" : expected.ColorPrimaries,
                ColorTransfer = expected == null ? "" : expected.ColorTransfer,
                ColorSpace = expected == null ? "" : expected.ColorSpace,
                RealFrameRate = frameRate,
                AverageFrameRate = frameRate
            });

            return source;
        }

        private static HdrPlaybackProfile CreateQualityRunHdrProfile(PlaybackQualityExpected? expected)
        {
            if (expected == null)
            {
                return HdrPlaybackProfile.Sdr();
            }

            return new HdrPlaybackProfile
            {
                Kind = ParseQualityRunHdrKind(expected.HdrKind),
                VideoRange = expected.VideoRange,
                ColorPrimaries = expected.ColorPrimaries,
                ColorTransfer = expected.ColorTransfer,
                ColorSpace = expected.ColorSpace,
                Codec = expected.Codec,
                IsDolbyVision = expected.IsDolbyVision == true,
                DolbyVisionProfile = expected.DolbyVisionProfile,
                DolbyVisionCompatibilityId = expected.DolbyVisionCompatibilityId,
                HasHdr10BaseLayer = expected.HasHdr10BaseLayer == true,
                HasHlgBaseLayer = expected.HasHlgBaseLayer == true
            };
        }

        private static HdrPlaybackKind ParseQualityRunHdrKind(string hdrKind)
        {
            if (string.Equals(hdrKind, "Hdr10", StringComparison.Ordinal))
            {
                return HdrPlaybackKind.Hdr10;
            }

            if (string.Equals(hdrKind, "Hlg", StringComparison.Ordinal))
            {
                return HdrPlaybackKind.Hlg;
            }

            if (string.Equals(hdrKind, "DolbyVisionWithHdr10Fallback", StringComparison.Ordinal))
            {
                return HdrPlaybackKind.DolbyVisionWithHdr10Fallback;
            }

            if (string.Equals(hdrKind, "DolbyVisionWithHlgFallback", StringComparison.Ordinal))
            {
                return HdrPlaybackKind.DolbyVisionWithHlgFallback;
            }

            if (string.Equals(hdrKind, "DolbyVisionUnsupported", StringComparison.Ordinal))
            {
                return HdrPlaybackKind.DolbyVisionUnsupported;
            }

            if (string.Equals(hdrKind, "UnknownHdr", StringComparison.Ordinal))
            {
                return HdrPlaybackKind.UnknownHdr;
            }

            return HdrPlaybackKind.Sdr;
        }

        private EmbyMediaSource CreateManualSource()
        {
            var source = new EmbyMediaSource
            {
                Id = "manual-url",
                Name = "Manual Direct Stream",
                DirectStreamUrl = StreamUrlBox.Text.Trim()
            };
            source.Streams.Add(new EmbyMediaStream
            {
                Index = 0,
                Kind = EmbyStreamKind.Video,
                DisplayTitle = UseNativePlaybackBackend ? "Native direct stream" : "System player stream"
            });

            return source;
        }

        private void UpdateStreamControls()
        {
            if (_replacingRoute || _playback.OpenToken.IsCancellationRequested) return;
            var descriptor = MenuDescriptor;
            if (descriptor != null && (_opening == null || _openingInteraction))
                _playback.RememberSelection(descriptor);
            // Don't replace the collection XAML is currently navigating.
            _refreshAfterPopup = IsAnyMoreDrawerComboBoxOpen();
            if (_refreshAfterPopup) return;
            _updatingStreamControls = true;
            try
            {
                SourceBox.Items.Clear();
                AudioStreamBox.Items.Clear();
                SubtitleStreamBox.Items.Clear();

                if (descriptor != null) _recoverySources = PlaybackOrchestrator.SelectableSources(descriptor.AvailableSources);
                _menuSource = descriptor?.MediaSource.Id ?? _playback.RecoveryRequest?.MediaSourceId ?? "";
                if (descriptor == null && !_retryAvailable)
                {
                    UpdateStreamControlStates();
                    return;
                }

                foreach (var source in _recoverySources)
                {
                    var option = new SourceOption(source.Id, CreateSourceLabel(source));
                    SourceBox.Items.Add(option);
                    if (string.Equals(source.Id, _menuSource, StringComparison.Ordinal))
                    {
                        SourceBox.SelectedItem = option;
                    }
                }

                if (descriptor != null)
                {
                    AddAudioOptions(descriptor);
                    AddSubtitleOptions(descriptor);
                }
                UpdateStreamControlStates();
            }
            finally
            {
                _updatingStreamControls = false;
            }
        }

        private void AddAudioOptions(PlaybackDescriptor descriptor)
        {
            var defaultOption = new StreamOption(null, AppLanguage.Text("默认", "Default"));
            AudioStreamBox.Items.Add(defaultOption);
            AudioStreamBox.SelectedItem = defaultOption;

            foreach (var stream in descriptor.MediaSource.AudioStreams)
            {
                var option = new StreamOption(stream.Index, CreateStreamLabel(stream));
                AudioStreamBox.Items.Add(option);
                if (descriptor.AudioStreamIndex == stream.Index)
                {
                    AudioStreamBox.SelectedItem = option;
                }
            }
        }

        private void AddSubtitleOptions(PlaybackDescriptor descriptor)
        {
            var offOption = new StreamOption(null, AppLanguage.Text("关闭", "Off"));
            SubtitleStreamBox.Items.Add(offOption);
            SubtitleStreamBox.SelectedItem = offOption;

            foreach (var stream in descriptor.MediaSource.SubtitleStreams.Where(SubtitleSelection.IsSupported))
            {
                var option = new StreamOption(stream.Index, CreateStreamLabel(stream));
                SubtitleStreamBox.Items.Add(option);
                if (descriptor.SubtitleStreamIndex == stream.Index)
                {
                    SubtitleStreamBox.SelectedItem = option;
                }
            }
        }

        private void UpdateStreamControlStates()
        {
            var state = _orchestrator.State;
            var canEdit = !_leaving && (!_playback.Busy || _opening?.Menu != null && !_playback.OpenToken.IsCancellationRequested);
            var hasActivePlayback = canEdit && (_opening?.Menu != null ||
                _hasPlaybackContext && state != CorePlaybackState.Failed && state != CorePlaybackState.Stopped);

            SourceBox.IsEnabled = canEdit && (_retryAvailable || hasActivePlayback) &&
                SourceBox.Items.OfType<SourceOption>().Any(option => option.Id != _menuSource);
            bool routes = _routeServer?.Routes?.Count > 1;
            RouteButton.Visibility = routes ? Visibility.Visible : Visibility.Collapsed;
            RouteButton.IsEnabled = routes && !_leaving;
            SourceButton.IsEnabled = SourceBox.IsEnabled;
            Grid.SetColumn(AudioButton, routes ? 6 : 2);
            Grid.SetColumn(SubtitleButton, routes ? 7 : 6);
            Grid.SetColumn(MoreButton, routes ? 8 : 7);
            AudioButton.IsEnabled = AudioStreamBox.IsEnabled = hasActivePlayback && AudioStreamBox.Items.Count > 1;
            SubtitleButton.IsEnabled = SubtitleStreamBox.IsEnabled = hasActivePlayback && SubtitleStreamBox.Items.Count > 1;
            var updating = _updatingStreamControls;
            _updatingStreamControls = true;
            try { UpdateSubtitleEncoding(); }
            finally { _updatingStreamControls = updating; }
            UpdateOverlayPlacement();
        }

        private void UpdateOverlayPlacement()
        {
            // Measure the visible border for subtitle placement, never the unscaled child.
            var xbox = Windows.System.Profile.AnalyticsInfo.VersionInfo.DeviceFamily == "Windows.Xbox";
            var layout = PlaybackOverlayLayout.Measure(ActualWidth, ActualHeight, xbox);
            var compact = layout.Compact;
            var narrow = layout.Narrow;
            var margin = xbox ? new Thickness(0, 0, 0, layout.BottomInset)
                : compact ? new Thickness(8, 0, 8, layout.BottomInset) : _transportMargin;
            ManualDebugPanel.Margin = new Thickness(margin.Left, margin.Bottom, margin.Right, margin.Bottom);
            PlaybackTransportStrip.Visibility = _moreVisible ? Visibility.Collapsed : Visibility.Visible;
            PlaybackTransportStrip.Margin = margin;
            PlaybackTransportStrip.MaxWidth = layout.StripWidth;
            var launchHeight = ManualDebugPanel.Visibility == Visibility.Visible
                ? ManualDebugPanel.ActualHeight + ManualDebugPanel.Margin.Top : 0;
            var fittedHeight = layout.FittedHeight(ActualHeight, launchHeight);
            PlaybackTransportStrip.MaxHeight = fittedHeight;
            TransportCanvas.Width = layout.CanvasWidth;
            ScrubHint.MaxHeight = Math.Min(54, ActualHeight * .055);
            ScrubHint.MaxWidth = Math.Max(0, ActualWidth * .66);
            ScrubHint.Margin = new Thickness(0, 0, 0, layout.BottomInset);
            TransportCanvas.Padding = compact ? new Thickness(12, 10, 12, 12) : new Thickness(30, 16, 30, 18);
            PlaybackTransportStrip.CornerRadius = new CornerRadius(Math.Min(31, PlaybackTransportStrip.MaxWidth / 40));
            TransportControlsPanel.ColumnSpacing = compact ? 6 : 14;
            UpdateSummaryVisibility(compact);
            TimePanel.Spacing = narrow ? 4 : 12;
            CurrentTimeBlock.FontSize = DurationBlock.FontSize = TimeDivider.FontSize = narrow ? 19 : 23;
            SeekBackLabel.Text = narrow ? "10" : AppLanguage.Text("10 秒", "10 s");
            SeekForwardLabel.Text = SeekBackLabel.Text;
            MoreDrawer.MaxWidth = layout.DrawerWidth;
            MoreDrawer.MaxHeight = Math.Min(ActualHeight * .8, fittedHeight);
            MoreDrawer.Margin = xbox ? margin : compact ? new Thickness(8) : _drawerMargin;
            UpdateSubtitleInset();
        }

        private void UpdateSubtitleInset()
        {
            // Use a fraction so the inset works across XAML scaling and swap chain resolutions.
            var panel = _moreVisible ? MoreDrawer : PlaybackTransportStrip;
            var inset = _overlayVisible && ActualHeight > 0 && panel.ActualHeight > 0
                ? (panel.ActualHeight + panel.Margin.Bottom + 12) / ActualHeight
                : 0;
            _nativeEngine?.SetSubtitleBottomInset((float)inset);
        }

        // Late reports from a previous client must never trigger verification
        // against a replacement session, even with nested URL prefixes.
        private HttpClient CreatePlaybackHttpClient(EmbySession owner) =>
            new(new PlaybackSessionHandler(() => ReferenceEquals(_session, owner) ? owner : null, _sessionStore));

        private async Task EnsureEmbyClientAsync()
        {
            if (_embyClient != null && _session != null)
            {
                return;
            }

            _session = await _sessionStore.LoadAsync();
            if (_leaving || _session == null)
            {
                return;
            }

            _httpClient = CreatePlaybackHttpClient(_session);
            _embyClient = EmbyClientFactory.Create(_httpClient, _session);
            _playback.Bind(_embyClient, _session);
            LoadRoutes();
            UpdateStreamControlStates();
        }

        private void TimelineTimer_OnTick(object? sender, object e)
        {
            // A pinned overlay can become idle without another input event.
            if (ShouldKeepOverlayPinned())
            {
                _overlayIdle.Reset();
            }
            else if (!_overlayIdle.IsRunning)
            {
                _overlayIdle.Start();
            }
            else if (_overlayIdle.Elapsed >= OverlayTimeout)
            {
                HideOverlay();
                return;
            }

            if (_hasPlaybackContext && !_replacingRoute && !_seekGesture.IsPreviewing)
            {
                UpdateProgressSlider();
            }
        }

        private void ProgressTimer_OnTick(object? sender, object e)
        {
            if (_seekingTo.HasValue || _replacingRoute) return;
            _playback.ReportProgress(PlaybackProgressEvent.TimeUpdate);
            RefreshTimelineDuration();
            UpdateProgressSlider();
        }

        private void PauseFlashTimer_OnTick(object? sender, object e)
        {
            _pauseFlashTimer.Stop();
            PauseFlash.Visibility = Visibility.Collapsed;
        }

        private void UpdatePlaybackBadge()
        {
            var state = _orchestrator.State;
            var paused = state == CorePlaybackState.Paused;
            if (paused && !_showingPause && !_seekingTo.HasValue)
            {
                PauseFlash.Visibility = Visibility.Visible;
                _pauseFlashTimer.Start();
            }
            if (!paused || _seekingTo.HasValue)
            {
                _pauseFlashTimer.Stop();
                PauseFlash.Visibility = Visibility.Collapsed;
            }
            _showingPause = paused;
            var label = _seekingTo.HasValue ? AppLanguage.Text("正在跳转…", "Seeking…") :
                state == CorePlaybackState.Buffering ? AppLanguage.Text("正在缓冲…", "Buffering…") : paused ? AppLanguage.Text("已暂停", "Paused") : "";
            PlaybackBadgeText.Text = label;
            PausedIcon.Visibility = paused && !_seekingTo.HasValue ? Visibility.Visible : Visibility.Collapsed;
            PlaybackBadge.Visibility = label.Length == 0 ? Visibility.Collapsed : Visibility.Visible;
        }

        private void UpdateStatus(CorePlaybackState state, string message = "")
        {
            var failed = state == CorePlaybackState.Failed && _playback.CanRetry;
            if (failed && !_retryAvailable)
            {
                _retryAvailable = true;
                if (_moreVisible) CloseMoreDrawer();
                UpdateStreamControls();
            }
            _retryAvailable = failed;
            UpdatePlaybackBadge();
            StatusBlock.Text = state switch
            {
                CorePlaybackState.Failed => PlaybackFailureText(message),
                CorePlaybackState.Opening when _retrying => AppLanguage.Text("正在重试…", "Retrying…"),
                CorePlaybackState.Opening => AppLanguage.Text("正在加载…", "Loading…"),
                CorePlaybackState.Buffering => AppLanguage.Text("正在缓冲…", "Buffering…"),
                CorePlaybackState.Stopped => AppLanguage.Text("已停止", "Stopped"),
                _ => message
            };
            StatusBlock.Visibility = string.IsNullOrWhiteSpace(StatusBlock.Text)
                ? Visibility.Collapsed : Visibility.Visible;
        }

        private static string PlaybackFailureText(string message)
        {
            if (message.Contains("Dolby Vision", StringComparison.OrdinalIgnoreCase))
                return AppLanguage.Text("此杜比视界片源不受支持，请返回选择其他版本。",
                    "Unsupported Dolby Vision source. Go back and select another version.");
            if (message.Contains("ParentalControl", StringComparison.OrdinalIgnoreCase))
                return AppLanguage.Text("家长控制限制了访问。", "Access restricted by parental controls.");
            if (message.Contains("401") || message.Contains("403"))
                return AppLanguage.Text("没有播放权限。请返回检查账户或重新登录。",
                    "Playback denied. Check your account or sign in again.");
            if (message.Contains("requested media source is unavailable", StringComparison.OrdinalIgnoreCase))
                return AppLanguage.Text("当前片源不可用，请选择其他片源或切换线路。", "Source unavailable. Change source or route.");
            return AppLanguage.Text("播放失败，请检查连接后重试。",
                "Playback failed. Check your connection and retry.");
        }

        private void ShowOverlay()
        {
            ShowOverlay(_moreVisible);
        }

        private void ShowOverlay(bool showMore)
        {
            ShowOverlay(showMore, false);
        }

        private void ShowOverlay(bool showMore, bool preserveMoreDrawerFocus,
            PlaybackTransportFocusTarget origin = PlaybackTransportFocusTarget.More)
        {
            CancelScrub();
            var wasOverlayVisible = _overlayVisible;
            if (!wasOverlayVisible && _hasPlaybackContext)
            {
                UpdateProgressSlider();
            }
            if (!_overlayVisible)
            {
                _overlayVisible = true;
                OverlayRoot.Visibility = Visibility.Visible;
                _timelineTimer.Start();
            }

            if (showMore) _transportNavigation.OpenDrawer(origin);
            else if (_moreVisible) _transportNavigation.CloseDrawer(GetDefaultTransportFocusTarget());
            MoreDrawer.Visibility = _moreVisible ? Visibility.Visible : Visibility.Collapsed;
            UpdateOverlayPlacement();
            if (_moreVisible)
            {
                SetTransportTarget(null);
                if (!preserveMoreDrawerFocus)
                {
                    FocusMoreDrawer();
                }
            }
            else
            {
                FocusTransportForOverlay(wasOverlayVisible);
            }

            _overlayIdle.Restart();
        }

        private void KeepOverlayVisibleIfPinned()
        {
            if (!ShouldKeepOverlayPinned())
            {
                return;
            }

            if (!_overlayVisible)
            {
                CancelScrub();
                _overlayVisible = true;
                OverlayRoot.Visibility = Visibility.Visible;
                _timelineTimer.Start();
                FocusTransportForOverlay(false);
                UpdateSubtitleInset();
            }

            _overlayIdle.Reset();
        }

        private void CloseMoreDrawer()
        {
            var origin = _transportNavigation.CloseDrawer(GetDefaultTransportFocusTarget());
            UpdateMoreDrawerFocusVisuals(null);
            MoreDrawer.Visibility = Visibility.Collapsed;
            InfoPanel.Visibility = Visibility.Collapsed;
            _infoVisible = false;
            UpdateOverlayPlacement();
            FocusTransportTarget(origin);

            _overlayIdle.Restart();
        }

        private void FocusTransportForOverlay(bool wasOverlayVisible)
        {
            if (!wasOverlayVisible ||
                !_transportNavigation.Current.HasValue ||
                !IsTransportTargetEnabled(_transportNavigation.Current.Value))
            {
                FocusTransportTarget(GetDefaultTransportFocusTarget());
                return;
            }

            FocusTransportTarget(_transportNavigation.Current.Value);
        }

        private PlaybackTransportFocusTarget GetDefaultTransportFocusTarget()
        {
            return PlaybackTransportFocusPolicy.GetDefaultTarget(
                _opening == null ? _orchestrator.State : CorePlaybackState.Opening,
                PauseButton.IsEnabled,
                ResumeButton.IsEnabled,
                SeekBackButton.IsEnabled,
                SeekForwardButton.IsEnabled,
                MoreButton.IsEnabled,
                StopButton.IsEnabled,
                SourceButton.IsEnabled,
                AudioButton.IsEnabled,
                SubtitleButton.IsEnabled, RouteButton.IsEnabled, RetryButton.IsEnabled);
        }

        private void FocusTransportTarget(PlaybackTransportFocusTarget target)
        {
            if (_routeMenuOpen) return;
            if (!IsTransportTargetEnabled(target))
            {
                target = GetDefaultTransportFocusTarget();
            }

            var control = TransportControl(target);
            if (ReferenceEquals(FocusManager.GetFocusedElement(), control) ||
                control.Focus(FocusState.Keyboard) || control.Focus(FocusState.Programmatic))
            {
                if (_transportNavigation.Current != target) SetTransportTarget(target);
            }
        }

        private static readonly PlaybackTransportFocusTarget[] TransportTargets =
            Enum.GetValues<PlaybackTransportFocusTarget>();

        private Control TransportControl(PlaybackTransportFocusTarget target) => target switch
        {
            PlaybackTransportFocusTarget.Timeline => ProgressSlider,
            PlaybackTransportFocusTarget.Pause => PauseButton,
            PlaybackTransportFocusTarget.Resume => ResumeButton,
            PlaybackTransportFocusTarget.Retry => RetryButton,
            PlaybackTransportFocusTarget.SeekBack => SeekBackButton,
            PlaybackTransportFocusTarget.SeekForward => SeekForwardButton,
            PlaybackTransportFocusTarget.Route => RouteButton,
            PlaybackTransportFocusTarget.Source => SourceButton,
            PlaybackTransportFocusTarget.Audio => AudioButton,
            PlaybackTransportFocusTarget.Subtitles => SubtitleButton,
            PlaybackTransportFocusTarget.Stop => StopButton,
            PlaybackTransportFocusTarget.More => MoreButton,
            _ => throw new ArgumentOutOfRangeException(nameof(target))
        };

        private void UpdateTransportFocusVisuals(PlaybackTransportFocusTarget? target)
        {
            TimelineFocus.Visibility = target == PlaybackTransportFocusTarget.Timeline && !_moreVisible
                ? Visibility.Visible : Visibility.Collapsed;
            foreach (var item in TransportTargets)
            {
                if (item == PlaybackTransportFocusTarget.Timeline) continue;
                var button = TransportControl(item);
                var state = item != target || _moreVisible || !button.IsEnabled ? "Rest" : item switch
                {
                    PlaybackTransportFocusTarget.Retry => "Pill",
                    PlaybackTransportFocusTarget.SeekBack or PlaybackTransportFocusTarget.SeekForward => "Pill",
                    _ => "Disc"
                };
                if (state != "Rest") button.ApplyTemplate();
                VisualStateManager.GoToState(button, state, false);
            }
        }

        private bool TryGetTransportTarget(object? element, out PlaybackTransportFocusTarget target)
        {
            foreach (var item in TransportTargets)
            {
                if (ReferenceEquals(element, TransportControl(item)))
                {
                    target = item;
                    return true;
                }
            }

            target = default;
            return false;
        }

        private bool IsTransportTargetEnabled(PlaybackTransportFocusTarget target)
        {
            var button = TransportControl(target);
            return button.IsEnabled && button.Visibility == Visibility.Visible;
        }

        private async Task ActivateFocusedTransportControlAsync()
        {
            var target = _transportNavigation.Current ?? GetDefaultTransportFocusTarget();
            if (!IsTransportTargetEnabled(target))
            {
                target = GetDefaultTransportFocusTarget();
                FocusTransportTarget(target);
            }

            switch (target)
            {
                case PlaybackTransportFocusTarget.Timeline:
                    // A pending edit is resolved by the overlay policy. Otherwise
                    // remain here; never activate the button below the timeline.
                    _overlayIdle.Restart();
                    return;

                case PlaybackTransportFocusTarget.Pause:
                    await RunPlaybackCommandAsync(PausePlaybackAsync);
                    return;

                case PlaybackTransportFocusTarget.Retry:
                    await RetryPlaybackAsync();
                    return;

                case PlaybackTransportFocusTarget.Resume:
                    await RunPlaybackCommandAsync(ResumePlaybackAsync);
                    return;

                case PlaybackTransportFocusTarget.SeekBack:
                    QueueSkip(-1);
                    return;

                case PlaybackTransportFocusTarget.SeekForward:
                    QueueSkip(1);
                    return;

                case PlaybackTransportFocusTarget.Route:
                    ShowRoutes();
                    return;

                case PlaybackTransportFocusTarget.Source:
                    if (!OfferRenewal(target)) ShowOverlay(true, false, target);
                    return;
                case PlaybackTransportFocusTarget.Audio:
                case PlaybackTransportFocusTarget.Subtitles:
                case PlaybackTransportFocusTarget.More:
                    ShowOverlay(true, false, target);
                    return;

                case PlaybackTransportFocusTarget.Stop:
                    await StopAndReturnAsync();
                    return;
            }
        }

        private void FocusMoreDrawer()
        {
            var generation = _transportNavigation.DrawerGeneration;
            // A freshly revealed ComboBox must be arranged before opening its
            // popup. Otherwise XAML can close it again during the first layout.
            MoreDrawer.UpdateLayout();
            _ = Dispatcher.RunAsync(CoreDispatcherPriority.Normal, () =>
            {
                var (target, activate) = PlaybackMoreDrawerFocusPolicy.Entry(_transportNavigation.DrawerOrigin,
                    SourceBox.IsEnabled, AudioStreamBox.IsEnabled, SubtitleStreamBox.IsEnabled);
                var focused = GetFocusedMoreDrawerTarget();
#if DEBUG
                if (HarnessSession.Controls)
                    HarnessSession.Mark($"picker-entry {generation} {target} {focused} {activate} {SourceBox.ActualWidth}");
#endif
                if (_transportNavigation.CanEnterDrawer(generation, IsAnyMoreDrawerComboBoxOpen(), focused, target))
                {
                    if (focused != target) FocusMoreDrawerTarget(target);
                    if (activate && GetFocusedMoreDrawerTarget() == target)
                    {
                        TryActivateFocusedMoreControl();
#if DEBUG
                        if (HarnessSession.Controls) HarnessSession.Mark("picker-expanded " + IsAnyMoreDrawerComboBoxOpen());
#endif
                    }
                }
            });
        }

        private void FocusMoreDrawerTarget(PlaybackMoreDrawerFocusTarget target)
        {
            Control control = target switch
            {
                PlaybackMoreDrawerFocusTarget.Source => SourceBox,
                PlaybackMoreDrawerFocusTarget.Audio => AudioStreamBox,
                PlaybackMoreDrawerFocusTarget.Subtitles => SubtitleStreamBox,
                PlaybackMoreDrawerFocusTarget.SubtitleEncoding => SubtitleEncodingBox,
                _ => InfoButton
            };
            if (!TryFocusMoreDrawerControl(control)) TryFocusMoreDrawerControl(InfoButton);
            UpdateMoreDrawerFocusVisuals(GetFocusedMoreDrawerTarget());
        }

        private static bool TryFocusMoreDrawerControl(Control control)
        {
            if (!control.IsEnabled)
            {
                return false;
            }

            return control.Focus(FocusState.Keyboard) ||
                control.Focus(FocusState.Programmatic);
        }

        private void MoreMenuPanel_OnGotFocus(object sender, RoutedEventArgs e)
        {
            if (_moreVisible)
            {
                UpdateMoreDrawerFocusVisuals(GetFocusedMoreDrawerTarget());
            }
        }

        private void UpdateMoreDrawerFocusVisuals(PlaybackMoreDrawerFocusTarget? target)
        {
            if (target.HasValue) QueueDrawerReveal();
            SetMoreDrawerControlVisual(SourceBox, SourceBoxFocus, target == PlaybackMoreDrawerFocusTarget.Source);
            SetMoreDrawerControlVisual(AudioStreamBox, AudioStreamBoxFocus, target == PlaybackMoreDrawerFocusTarget.Audio);
            SetMoreDrawerControlVisual(SubtitleStreamBox, SubtitleStreamBoxFocus, target == PlaybackMoreDrawerFocusTarget.Subtitles);
            SetMoreDrawerControlVisual(SubtitleEncodingBox, SubtitleEncodingBoxFocus, target == PlaybackMoreDrawerFocusTarget.SubtitleEncoding);
            SetMoreDrawerControlVisual(InfoButton, InfoButtonFocus, target == PlaybackMoreDrawerFocusTarget.Info);
        }

        private bool _drawerRevealQueued;

        private void QueueDrawerReveal()
        {
            if (_drawerRevealQueued || !_moreVisible) return;
            _drawerRevealQueued = true;
            _ = Dispatcher.RunAsync(CoreDispatcherPriority.Low, () =>
            {
                _drawerRevealQueued = false;
                // Resolve the current row after XAML's focus scroll and layout.
                // Never reposition a picker while its popup owns input.
                if (!ReferenceEquals(Frame?.Content, this) || !GetFocusedMoreDrawerTarget().HasValue ||
                    FocusManager.GetFocusedElement() is not Control control ||
                    control.Parent is not FrameworkElement row) return;
                var view = MoreMenuViewport;
                var top = row.TransformToVisual(view).TransformPoint(default).Y;
                // Keep the label in context and the bottom of the glow inside the viewport.
                var bottom = top + row.ActualHeight + MoreMenuPanel.Padding.Bottom;
                var context = control == InfoButton && _infoVisible
                    ? Math.Max(bottom, InfoPanel.TransformToVisual(view).TransformPoint(default).Y + InfoPanel.ActualHeight)
                    : bottom;
                var offset = PlaybackOverlayLayout.DrawerOffset(view.VerticalOffset, view.ScrollableHeight,
                    view.ActualHeight, top, bottom, context);
                if (Math.Abs(offset - view.VerticalOffset) >= .5)
                    view.ChangeView(null, offset, null, true);
            });
        }

        private static void SetMoreDrawerControlVisual(Control control, Image layer, bool isFocused)
        {
            layer.Opacity = isFocused ? 1 : 0;
            control.Background = (Brush)Application.Current.Resources[isFocused ? "AppTransparentBrush" : "PlaybackActionBrush"];
        }

        private PlaybackMoreDrawerFocusTarget? GetFocusedMoreDrawerTarget()
        {
            if (!_moreVisible || IsAnyMoreDrawerComboBoxOpen()) return null;
            var focused = FocusManager.GetFocusedElement();
            if (ReferenceEquals(focused, SourceBox)) return PlaybackMoreDrawerFocusTarget.Source;
            if (ReferenceEquals(focused, AudioStreamBox)) return PlaybackMoreDrawerFocusTarget.Audio;
            if (ReferenceEquals(focused, SubtitleStreamBox)) return PlaybackMoreDrawerFocusTarget.Subtitles;
            if (ReferenceEquals(focused, SubtitleEncodingBox)) return PlaybackMoreDrawerFocusTarget.SubtitleEncoding;
            if (ReferenceEquals(focused, InfoButton)) return PlaybackMoreDrawerFocusTarget.Info;
            return null;
        }

        private bool IsAnyMoreDrawerComboBoxOpen()
        {
            return SourceBox.IsDropDownOpen ||
                AudioStreamBox.IsDropDownOpen ||
                SubtitleStreamBox.IsDropDownOpen || SubtitleEncodingBox.IsDropDownOpen;
        }

        private void HideOverlay()
        {
            if (!_overlayVisible || _moreVisible || _retryAvailable || _routeMenuOpen)
            {
                return;
            }

            CancelScrub();
            _progressPointer = null;
            _overlayIdle.Reset();
            _overlayVisible = false;
            _timelineTimer.Stop();
            OverlayRoot.Visibility = Visibility.Collapsed;
            MoreDrawer.Visibility = Visibility.Collapsed;
            SeekPreviewBlock.Visibility = Visibility.Collapsed;
            _infoVisible = false;
            UpdateOverlayPlacement();
            SetTransportTarget(null);
            Focus(FocusState.Programmatic);
        }

        private async Task CommitSeekPreviewAsync(long positionTicks, long acceptedMs)
        {
            if (!_keyHandlerAttached || !IsPlaybackSeekable()) return;
            if (!_seekGesture.HasPendingTarget) ShowScrubFeedback(positionTicks, pending: true);
#if DEBUG
            var dispatchMs = Environment.TickCount64 - acceptedMs;
            HarnessSession.Mark("seek-start " + positionTicks);
#endif
            await _playback.SeekAsync(positionTicks);
            if (!_keyHandlerAttached || !IsPlaybackSeekable()) return;
#if DEBUG
            HarnessSession.Mark("seek-complete");
            HarnessSession.Mark("seek-dispatch-ms " + dispatchMs);
#endif
            UpdateStatus(_orchestrator.State);
            UpdateProgressSlider();
            if (_infoVisible)
            {
                UpdateInfo();
            }
        }

        private void UpdateSeekPreviewBlock()
        {
            SeekPreviewBlock.Text = PlaybackSeekPreviewPrompt.Format(
                TimeSpan.FromTicks(Math.Max(0, _seekGesture.TargetTicks)));
            SeekPreviewBlock.Visibility = Visibility.Visible;
        }

        private bool IsPlaybackSeekable()
        {
            var state = _orchestrator.State;
            return !_replacingRoute && _opening == null && _orchestrator.CurrentDescriptor != null &&
                state != CorePlaybackState.Stopped &&
                state != CorePlaybackState.Failed &&
                state != CorePlaybackState.Opening;
        }

        private void RefreshTimelineDuration()
        {
            var source = _orchestrator.CurrentMediaSource;
            var observedDurationTicks = _orchestrator.CurrentDurationTicks;
            _durationTicks = PlaybackTimelineDurationPolicy.Resolve(
                observedDurationTicks,
                0,
                _fallbackDurationTicks);

            if (source != null && observedDurationTicks > 0)
            {
                source.RunTimeTicks = observedDurationTicks;
            }
        }

        private void UpdateProgressSlider()
        {
            var positionTicks = _seekGesture.HasPendingTarget ? _seekGesture.TargetTicks : _seekingTo ?? GetCurrentPositionTicks();
            var positionSeconds = Math.Max(0, TimeSpan.FromTicks(positionTicks).TotalSeconds);
            var durationSeconds = _durationTicks > 0
                ? TimeSpan.FromTicks(_durationTicks).TotalSeconds
                : Math.Max(ProgressSlider.Maximum, positionSeconds);

            _updatingProgressSlider = true;
            try
            {
                ProgressSlider.Maximum = Math.Max(1, durationSeconds);
                ProgressSlider.Value = Math.Min(ProgressSlider.Maximum, positionSeconds);
                var fraction = ProgressSlider.Value / ProgressSlider.Maximum;
                ElapsedTrack.Width = new GridLength(fraction, GridUnitType.Star);
                RemainingTrack.Width = new GridLength(1 - fraction, GridUnitType.Star);
                CurrentTimeBlock.Text = FormatPosition(TimeSpan.FromSeconds(positionSeconds));
                DurationBlock.Text = _durationTicks > 0
                    ? FormatPosition(TimeSpan.FromTicks(_durationTicks))
                    : "--:--";
            }
            finally
            {
                _updatingProgressSlider = false;
            }
        }

        private bool ShouldKeepOverlayPinned()
        {
            return _routeMenuOpen || PlaybackOverlayInputPolicy.ShouldKeepOverlayPinned(
                _moreVisible,
                (_overlayVisible && _seekGesture.HasPendingTarget) || _progressPointer.HasValue,
                _launchRequest == null && ManualDebugPanel.Visibility == Visibility.Visible,
                IsPlaybackOpeningOrBusy(),
                PlaybackNeedsAttention(),
                _overlayVisible);
        }

        private bool IsPlaybackOpeningOrBusy()
        {
            return _playback.Busy || _orchestrator.State == CorePlaybackState.Opening;
        }

        private bool PlaybackNeedsAttention()
        {
            return _retryAvailable || (!_retrying && _orchestrator.State == CorePlaybackState.Failed);
        }

        private void UpdateControlStates()
        {
            var state = _orchestrator.State;
            var hasActivePlayback = _opening == null && _hasPlaybackContext &&
                state != CorePlaybackState.Failed &&
                state != CorePlaybackState.Stopped;
            var showResume = hasActivePlayback && state == CorePlaybackState.Paused;

            ManualStartButton.IsEnabled = _launchRequest == null && IsSupportedDirectStreamUrl(StreamUrlBox.Text);
            var focusRetry = !_routeMenuOpen && _retryAvailable && !_playback.Busy && !RetryButton.IsEnabled;
            RetryButton.Visibility = _retryAvailable ? Visibility.Visible : Visibility.Collapsed;
            RetryButton.IsEnabled = _retryAvailable && !_playback.Busy;
            PauseButton.Visibility = showResume || _retryAvailable ? Visibility.Collapsed : Visibility.Visible;
            ResumeButton.Visibility = showResume ? Visibility.Visible : Visibility.Collapsed;
            PauseButton.IsEnabled = hasActivePlayback && state != CorePlaybackState.Paused;
            ResumeButton.IsEnabled = hasActivePlayback && state == CorePlaybackState.Paused;
            StopButton.IsEnabled = hasActivePlayback || (_launchRequest != null && Frame?.CanGoBack == true);
            ProgressSlider.IsEnabled = hasActivePlayback && IsPlaybackSeekable();
            SeekBackButton.IsEnabled = SeekForwardButton.IsEnabled = ProgressSlider.IsEnabled;
            SeekBackButton.Visibility = SeekForwardButton.Visibility = _retryAvailable ? Visibility.Collapsed : Visibility.Visible;
            MoreButton.IsEnabled = true;
            InfoButton.IsEnabled = true;
            UpdateTrackSummary();

            if (focusRetry)
            {
                ShowOverlay(false);
                FocusTransportTarget(PlaybackTransportFocusTarget.Retry);
                return;
            }
            if (_overlayVisible && !_moreVisible)
            {
                if (!_transportNavigation.Current.HasValue ||
                    !IsTransportTargetEnabled(_transportNavigation.Current.Value))
                {
                    FocusTransportTarget(GetDefaultTransportFocusTarget());
                }
                else
                {
                    UpdateTransportFocusVisuals(_transportNavigation.Current);
                }
            }
        }

        private void UpdateInfo()
        {
            var descriptor = _orchestrator.CurrentDescriptor;
            var source = descriptor?.MediaSource;
            var position = TimeSpan.FromTicks(GetCurrentPositionTicks());

            if (descriptor == null || source == null)
            {
                InfoBlock.Text = AppLanguage.Text("当前位置  ", "Position  ") + FormatPosition(position) + Environment.NewLine +
                    CreateDisplayDiagnosticLines();
                return;
            }

            InfoBlock.Text =
                AppLanguage.Text("影片  ", "Title  ") + NowPlayingBlock.Text + Environment.NewLine +
                AppLanguage.Text("片源  ", "Source  ") + CreateSourceLabel(source) + Environment.NewLine +
                AppLanguage.Text("音轨  ", "Audio  ") + CreateSelectedStreamLabel(source, descriptor.AudioStreamIndex, EmbyStreamKind.Audio, AppLanguage.Text("默认", "Default")) + Environment.NewLine +
                AppLanguage.Text("字幕  ", "Subtitles  ") + CreateSelectedStreamLabel(source, descriptor.SubtitleStreamIndex, EmbyStreamKind.Subtitle, AppLanguage.Text("关闭", "Off")) + Environment.NewLine +
                AppLanguage.Text("当前位置  ", "Position  ") + FormatPosition(position) + Environment.NewLine +
                CreateDisplayDiagnosticLines();
        }

        private void UpdateSummaryVisibility(bool compact)
        {
            var visible = !compact && !string.IsNullOrWhiteSpace(TrackSummaryBlock.Text);
            TrackSummaryBlock.Visibility = visible ? Visibility.Visible : Visibility.Collapsed;
            Grid.SetColumnSpan(NowPlayingBlock, visible ? 1 : 2);
        }

        private void UpdateTrackSummary()
        {
            var descriptor = MenuDescriptor;
            var source = descriptor?.MediaSource;
            if (descriptor == null || source == null)
            {
                TrackSummaryBlock.Text = "";
                UpdateSummaryVisibility(true);
                return;
            }

            var parts = new List<string>();
            if (source.Height > 0)
            {
                parts.Add(source.Height + "p" + (source.IsHdr ? " HDR" : ""));
            }

            var codec = source.VideoStreams.FirstOrDefault()?.Codec;
            if (!string.IsNullOrWhiteSpace(codec))
            {
                parts.Add(codec.ToUpperInvariant());
            }

            parts.Add(AppLanguage.Text("音轨 ", "Audio ") + TrackLanguage(source.AudioStreams, descriptor.AudioStreamIndex, AppLanguage.Text("默认", "Default")));
            parts.Add(AppLanguage.Text("字幕 ", "Subtitles ") + TrackLanguage(source.SubtitleStreams, descriptor.SubtitleStreamIndex, AppLanguage.Text("关闭", "Off")));
            TrackSummaryBlock.Text = string.Join("   ·   ", parts);
            UpdateSummaryVisibility(TransportCanvas.Width < 1224);
        }

        private static string TrackLanguage(IEnumerable<EmbyMediaStream> streams, int? index, string fallback)
        {
            if (!index.HasValue)
            {
                return fallback;
            }

            var stream = streams.FirstOrDefault(s => s.Index == index);
            return stream?.Language?.ToLowerInvariant() switch
            {
                "zh" or "zho" or "chi" => AppLanguage.Text("中文", "Chinese"),
                "en" or "eng" => AppLanguage.Text("英语", "English"),
                "ja" or "jpn" => AppLanguage.Text("日语", "Japanese"),
                "ko" or "kor" => AppLanguage.Text("韩语", "Korean"),
                "fr" or "fra" or "fre" => AppLanguage.Text("法语", "French"),
                null or "" or "und" => AppLanguage.Text("第 ", "Track ") + index + AppLanguage.Text(" 轨", ""),
                _ => stream.Language
            };
        }

        private string CreateDisplayDiagnosticLines()
        {
            if (!(_backend is IPlaybackBackendDiagnostics diagnostics))
            {
                return "";
            }

            var status = diagnostics.DisplayStatus;
            var unknown = AppLanguage.Text("未知", "Unknown");
            var swapChainFormat = string.IsNullOrWhiteSpace(status.SwapChainFormat)
                ? unknown
                : status.SwapChainFormat;
            var colorSpace = string.IsNullOrWhiteSpace(status.SwapChainColorSpace)
                ? unknown
                : status.SwapChainColorSpace;
            var inputColorSpace = string.IsNullOrWhiteSpace(status.VideoProcessorInputColorSpace)
                ? unknown
                : status.VideoProcessorInputColorSpace;
            var outputColorSpace = string.IsNullOrWhiteSpace(status.VideoProcessorOutputColorSpace)
                ? unknown
                : status.VideoProcessorOutputColorSpace;
            var conversionStatus = string.IsNullOrWhiteSpace(status.VideoProcessorConversionStatus)
                ? AppLanguage.Text("尚未运行", "Not run")
                : status.VideoProcessorConversionStatus;

            var toneMappingLine = status.HasMissingToneMappingImplementation
                ? AppLanguage.Text("缺少色调映射，显示色彩可能有差异", "Tone mapping unavailable. Colors may differ.") + Environment.NewLine
                : status.RequiresExplicitToneMapping
                    ? AppLanguage.Text("需要色调映射，显示色彩可能有差异", "Tone mapping required. Colors may differ.") + Environment.NewLine
                    : "";

            var output = status.HasValidatedHdr10Output ? "HDR10 · 10-bit PQ" :
                status.HdrStatus == HdrOutputStatus.Failed ? AppLanguage.Text("HDR 切换失败", "HDR switch failed") :
                status.IsHdrOutputActive ? AppLanguage.Text("HDR 模式 · 输出未验证", "HDR mode · output unverified") :
                status.HdrStatus == HdrOutputStatus.Unknown ? AppLanguage.Text("检测中", "Checking") : "SDR";
            var refresh = status.RefreshRateHz > 0 ? $" · {status.RefreshRateHz:0.###} Hz" : "";
            return
                AppLanguage.Text("视频输出  ", "Video output  ") + output + refresh + Environment.NewLine +
                AppLanguage.Text("交换链  ", "Swap chain  ") + swapChainFormat + " / " + colorSpace + (status.IsTenBitSwapChain ? " / 10-bit" : " / 8-bit") + Environment.NewLine +
                AppLanguage.Text("视频处理  ", "Processing  ") + conversionStatus + " / " + inputColorSpace + " -> " + outputColorSpace + Environment.NewLine +
                toneMappingLine;
        }

        private static string CreateSourceLabel(EmbyMediaSource source)
        {
            var label = string.IsNullOrWhiteSpace(source.Name) ? source.Id : source.Name;
            if (source.Width > 0 && source.Height > 0)
            {
                label += " · " + source.Width + "x" + source.Height;
            }

            if (source.HdrProfile.Kind != HdrPlaybackKind.Sdr)
            {
                var strategy = source.HdrProfile.PlaybackStrategy;
                label += " · " + (source.HdrProfile.Kind switch
                {
                    HdrPlaybackKind.DolbyVisionWithHdr10Fallback => AppLanguage.Text("杜比视界 · 使用 HDR10 兼容层", strategy),
                    HdrPlaybackKind.DolbyVisionWithHlgFallback => AppLanguage.Text("杜比视界 · 使用 HLG 兼容层", strategy),
#if NOIRA_ENABLE_DV5
                    HdrPlaybackKind.DolbyVisionUnsupported when DolbyVisionLabel.IsProfile5(source.HdrProfile) => DolbyVisionLabel.Requirement,
#endif
                    HdrPlaybackKind.DolbyVisionUnsupported => AppLanguage.Text("不支持此杜比视界片源", strategy),
                    HdrPlaybackKind.UnknownHdr => AppLanguage.Text("未知 HDR 格式", strategy),
                    _ => strategy
                });
            }

            return label;
        }

        private static string CreateStreamLabel(EmbyMediaStream stream)
        {
            if (!string.IsNullOrWhiteSpace(stream.DisplayTitle))
            {
                return stream.DisplayTitle;
            }

            var label = string.IsNullOrWhiteSpace(stream.Language) ? AppLanguage.Text("轨道 ", "Track ") + stream.Index : stream.Language;
            if (!string.IsNullOrWhiteSpace(stream.Codec))
            {
                label += " · " + stream.Codec;
            }

            if (!string.IsNullOrWhiteSpace(stream.ChannelLayout))
            {
                label += " · " + stream.ChannelLayout;
            }

            if (stream.IsExternal)
            {
                label += AppLanguage.Text(" · 外挂", " · External");
            }

            return label;
        }

        private static string CreateSelectedStreamLabel(
            EmbyMediaSource source,
            int? streamIndex,
            EmbyStreamKind streamKind,
            string fallback)
        {
            if (!streamIndex.HasValue)
            {
                return fallback;
            }

            var stream = source.Streams.FirstOrDefault(candidate =>
                candidate.Kind == streamKind && candidate.Index == streamIndex.Value);
            return stream == null ? fallback : CreateStreamLabel(stream);
        }

        private static bool IsSupportedDirectStreamUrl(string value)
        {
            if (string.IsNullOrWhiteSpace(value))
            {
                return false;
            }

            if (!Uri.TryCreate(value.Trim(), UriKind.Absolute, out var uri))
            {
                return false;
            }

            return uri.Scheme == Uri.UriSchemeHttp || uri.Scheme == Uri.UriSchemeHttps;
        }

        private long GetCurrentPositionTicks() => _playback.CurrentPosition();

        private static string FormatPosition(TimeSpan position)
        {
            return string.Format(
                "{0:D2}:{1:D2}:{2:D2}",
                (int)position.TotalHours,
                position.Minutes,
                position.Seconds);
        }

        private sealed class SourceOption
        {
            public SourceOption(string id, string label)
            {
                Id = id ?? "";
                Label = label ?? "";
            }

            public string Id { get; }

            public string Label { get; }

            public override string ToString()
            {
                return Label;
            }
        }

        private sealed class StreamOption
        {
            public StreamOption(int? streamIndex, string label)
            {
                StreamIndex = streamIndex;
                Label = label ?? "";
            }

            public int? StreamIndex { get; }

            public string Label { get; }

            public override string ToString()
            {
                return Label;
            }
        }
    }
}
