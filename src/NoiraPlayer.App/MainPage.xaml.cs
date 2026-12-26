using System;
using System.Globalization;
using NoiraPlayer.Core.Contracts;
using System.Threading.Tasks;
using Microsoft.Web.WebView2.Core;
using NoiraPlayer.App.Input;
using NoiraPlayer.App.Navigation;
using NoiraPlayer.App.Services;
using NoiraPlayer.App.Storage;
using NoiraPlayer.App.Web;
using NoiraPlayer.App.Views;
using NoiraPlayer.Core.Diagnostics;
using NoiraPlayer.Core.Input;
using Windows.Storage;
using Windows.System.Profile;
using Windows.UI.Core;
using Windows.UI.ViewManagement;
using Windows.UI.Xaml;
using Windows.UI.Xaml.Controls;
using Windows.UI.Xaml.Navigation;
using Windows.UI.Xaml.Input;
using Windows.UI.Xaml.Media;
using VirtualKey = Windows.System.VirtualKey;

namespace NoiraPlayer.App
{
    public sealed partial class MainPage : Page
    {
#if DEBUG
        private const string DevelopmentCommandFileName = "dev-command.json";
#endif
        private const string PackagedWebAppHostName = "app.noira.local";
        private const string PackagedWebAppFolderName = "WebCode";
        private const string PackagedWebAppUrl = "https://app.noira.local/index.html";
        private Wire.HostPlaybackReturnedEvent _returnMessage = new();
        private static readonly string ActivatedHomeMessage = Wire.Serialize(
            new Wire.HostActivatedHomeEvent());
        private const int PlaybackReturnNotificationMaxAttempts = 5;
        private readonly NoiraWebBridge _webBridge = new NoiraWebBridge();
        private IDisposable? _browseInputRegistration;
        private Uri _webAppSource = new Uri(PackagedWebAppUrl);
        private bool _playbackLaunchInFlight;
        private bool _playbackNavigationPending;
        private bool _playbackReturnNotificationInFlight;
        private bool _playbackReturnObserved;
        private bool _playbackTeardownCompleted;
        private bool _webViewInitialized;
        private bool _initializing;
        private int _document;
        private readonly WebInputSession _webInput = new();
        private bool _webInputReady => _webInput.Ready;
        private bool _homeNavigationRequested;
        private TaskCompletionSource<string?>? _activeEdit;

        public MainPage()
        {
            InitializeComponent();
            _webBridge.PlaybackBusy = () => _playbackLaunchInFlight || _playbackNavigationPending;
            // SplashScreen has a 120-unit mark viewport within its 620-unit canvas.
            // Match the WebView loading state even before bootstrap reports the device.
            LaunchCover.SizeChanged += (_, args) =>
                LaunchMark.Width = Math.Clamp(args.NewSize.Width * 110 / 1920, 48, 120) * 620 / 120;
            if (AnalyticsInfo.VersionInfo.DeviceFamily == "Windows.Xbox")
            {
                _webBridge.EditTextField = EditTextFieldAsync;
                PreviewKeyDown += SuppressMappedDirection;
                PreviewKeyUp += SuppressMappedDirection;
            }
            PlaybackDiagnosticsLog.WriteBuildMarker(typeof(MainPage));
            NavigationCacheMode = NavigationCacheMode.Required;
            Loaded += MainPage_OnLoaded;
            Unloaded += MainPage_OnUnloaded;
        }

        // The physical pump owns navigation. Stop the platform's second
        // representation before WebView can translate it to an ordinary arrow.
        private void SuppressMappedDirection(object sender, KeyRoutedEventArgs args)
        {
            if (!_webInputReady || _activeEdit != null || RecoveryPanel.Visibility == Visibility.Visible) return;
            if (args.OriginalKey is VirtualKey.GamepadDPadLeft or VirtualKey.GamepadDPadRight or
                VirtualKey.GamepadDPadUp or VirtualKey.GamepadDPadDown or
                VirtualKey.GamepadLeftThumbstickLeft or VirtualKey.GamepadLeftThumbstickRight or
                VirtualKey.GamepadLeftThumbstickUp or VirtualKey.GamepadLeftThumbstickDown)
                args.Handled = true;
        }

        protected override void OnNavigatedTo(NavigationEventArgs e)
        {
            base.OnNavigatedTo(e);
            if (!_playbackNavigationPending)
            {
                return;
            }

            _playbackReturnObserved = true;
            TryPostPlaybackReturned();
        }

        public void NavigateHome()
        {
            _homeNavigationRequested = true;
            TryPostHomeNavigationRequested();
        }

        private string? _notifiedScope;

        private void OnSessionExpired(string id)
        {
            _ = Dispatcher.RunAsync(CoreDispatcherPriority.Normal, NotifySessionExpired);
        }

        private void NotifySessionExpired()
        {
            if (_playbackLaunchInFlight || _playbackNavigationPending || !IsLoaded ||
                _webBridge.PendingExpiry() is not { } message || message.Scope == _notifiedScope ||
                ShellWebView.CoreWebView2 is not { } core) return;
            try
            {
                core.PostWebMessageAsJson(Wire.Serialize(message));
                _notifiedScope = message.Scope;
            }
            catch (Exception) { InputDiagnosticsLog.Write("Session notice deferred."); }
        }

        private async void MainPage_OnLoaded(object sender, RoutedEventArgs e)
        {
            SessionRecovery.Shared.Expired += OnSessionExpired;
            EnsureBrowseInputRegistration();
            if (RecoveryPanel.Visibility == Visibility.Visible)
            {
                RetryShell.Focus(FocusState.Keyboard);
                return;
            }
            await StartShellAsync();
        }

        private async Task StartShellAsync()
        {
            if (_initializing || RecoveryPanel.Visibility == Visibility.Visible) return;
            _initializing = true;
            try
            {
                await InitializeWebViewAsync();
                TryPostHomeNavigationRequested();
                TryPostPlaybackReturned();
            }
            catch (Exception error)
            {
                ShowRecovery(error.GetType().Name);
            }
            finally { _initializing = false; }
        }

        private void ShowRecovery(string reason)
        {
            if (RecoveryPanel.Visibility == Visibility.Visible) return;
            Language = AppLanguage.Current;
#if DEBUG
            HarnessSession.Mark("shell-failed " + reason);
#endif
            InputDiagnosticsLog.Write("Web shell failed " + reason);
            _document++;
            MarkWebInputNotReady();
            var chinese = AppLanguage.Current == "zh-CN";
            RecoveryText.Text = chinese ? "无法加载浏览页面。请重试。" : "Couldn’t load the browser. Try again.";
            RetryShell.Content = chinese ? "重试" : "Retry";
            RecoveryPanel.Visibility = Visibility.Visible;
            ShellWebView.IsHitTestVisible = false;
            ShellWebView.IsTabStop = false;
            if (ReferenceEquals(Frame?.Content, this)) RetryShell.Focus(FocusState.Keyboard);
        }

        private void RetryShell_OnClick(object sender, RoutedEventArgs args) => RetryShellLoad();

        private async void RetryShellLoad()
        {
            if (_initializing || RecoveryPanel.Visibility != Visibility.Visible) return;
            PlaybackPage.TeardownCompleted -= PlaybackPage_OnTeardownCompleted;
            _playbackNavigationPending = _playbackReturnObserved = _playbackTeardownCompleted = false;
            _returnMessage = new();
            RecoveryPanel.Visibility = Visibility.Collapsed;
            try
            {
                var previous = ShellWebView;
                ShellWebView = new Microsoft.UI.Xaml.Controls.WebView2();
                ShellRoot.Children.Remove(previous);
                try { previous.Close(); } catch (Exception) { /* Process already exited. */ }
                ShellRoot.Children.Insert(0, ShellWebView);
                _webViewInitialized = false;
                await StartShellAsync();
            }
            catch (Exception error) { ShowRecovery(error.GetType().Name); }
        }

        internal void NotifyMemoryPressure()
        {
            if (_webViewInitialized)
                ShellWebView.CoreWebView2?.PostWebMessageAsJson(Wire.Serialize(new Wire.HostMemoryPressureEvent()));
        }

        private void MainPage_OnUnloaded(object sender, RoutedEventArgs e)
        {
            SessionRecovery.Shared.Expired -= OnSessionExpired;
            MarkWebInputNotReady();
            _browseInputRegistration?.Dispose();
            _browseInputRegistration = null;
            InputDiagnosticsLog.Write("input context left BrowseWeb");
        }

        private async Task InitializeWebViewAsync()
        {
            if (_webViewInitialized)
            {
                return;
            }

            var owner = ShellWebView;
#if DEBUG
            await HarnessSession.ConnectLabAsync();
            if (!HarnessSession.Discover) HarnessSession.Mark("web-initializing");
#endif
            await owner.EnsureCoreWebView2Async();
            if (!ReferenceEquals(owner, ShellWebView)) return;
            var core = ShellWebView.CoreWebView2;
            if (core == null)
            {
                throw new InvalidOperationException("No WebView");
            }
            _webViewInitialized = true;
            core.ProcessFailed += (sender, args) =>
            {
                if (ReferenceEquals(owner, ShellWebView) &&
                    args.ProcessFailedKind is CoreWebView2ProcessFailedKind.BrowserProcessExited
                        or CoreWebView2ProcessFailedKind.RenderProcessExited
                        or CoreWebView2ProcessFailedKind.RenderProcessUnresponsive)
                    ShowRecovery(args.ProcessFailedKind.ToString());
            };
            core.NewWindowRequested += (_, args) => args.Handled = true;
#if !DEBUG
            core.Settings.AreDevToolsEnabled = false;
#endif

            core.Settings.AreDefaultContextMenusEnabled = false;
            core.Settings.IsStatusBarEnabled = false;
            core.Settings.IsPasswordAutosaveEnabled = false;
            core.Settings.IsGeneralAutofillEnabled = false;
            core.SetVirtualHostNameToFolderMapping(
                PackagedWebAppHostName,
                PackagedWebAppFolderName,
                CoreWebView2HostResourceAccessKind.Deny);
            // Compare the owning XAML control, not projected WebView2 event
            // senders. A callback may have a different managed wrapper.
            core.WebMessageReceived += (sender, args) =>
            {
                if (ReferenceEquals(owner, ShellWebView)) ShellWebView_OnWebMessageReceived(sender, args);
            };
            core.AddWebResourceRequestedFilter("https://art.noira.local/*", CoreWebView2WebResourceContext.Image);
            // WebView2 reports fetch() as XmlHttpRequest on some runtimes.
            core.AddWebResourceRequestedFilter("https://art.noira.local/*", CoreWebView2WebResourceContext.XmlHttpRequest);
            core.AddWebResourceRequestedFilter("https://art.noira.local/*", CoreWebView2WebResourceContext.Fetch);
            core.WebResourceRequested += (sender, args) =>
            {
                if (ReferenceEquals(owner, ShellWebView)) OnArtworkRequested(sender, args);
            };
            core.NavigationStarting += (sender, args) =>
            {
                if (!ReferenceEquals(owner, ShellWebView)) args.Cancel = true;
                else ShellWebView_OnNavigationStarting(sender, args);
            };
            core.NavigationCompleted += (sender, args) =>
            {
                if (ReferenceEquals(owner, ShellWebView)) OnFirstNavigationCompleted(sender, args);
            };

#if DEBUG
            if (HarnessSession.Discover)
            {
                await HarnessSession.DiscoverAsync();
                return;
            }
            if (!HarnessSession.Active && await TryRunDevelopmentPlaybackCommandAsync())
            {
                return;
            }
            if (HarnessSession.Active)
            {
                core.NavigationCompleted += async (_, args) =>
                {
                    if (ReferenceEquals(owner, ShellWebView) && args.IsSuccess && core.Source == PackagedWebAppUrl)
                        await HarnessSession.DriveAsync(core);
                };
            }
            else
#endif
            {
                _webAppSource = await WebViewSourceResolver.ResolveAsync(new Uri(PackagedWebAppUrl));
            }
#if DEBUG
            HarnessSession.Mark("web-source");
#endif
            ShellWebView.Source = _webAppSource;
            ShellWebView.Focus(FocusState.Programmatic);
        }

        private async void OnArtworkRequested(CoreWebView2 sender, CoreWebView2WebResourceRequestedEventArgs args)
        {
            var deferral = args.GetDeferral();
            var headers = "Cache-Control: no-store\r\nX-Content-Type-Options: nosniff\r\nAccess-Control-Allow-Origin: " +
                _webAppSource.GetLeftPart(UriPartial.Authority);
            try
            {
                var image = await _webBridge.GetArtworkAsync(args.Request.Uri);
                var stream = new System.IO.MemoryStream(image.Bytes, writable: false);
                args.Response = sender.Environment.CreateWebResourceResponse(
                    System.IO.WindowsRuntimeStreamExtensions.AsRandomAccessStream(stream), 200, "OK",
                    "Content-Type: " + image.Mime + "\r\n" + headers);
            }
            catch (Exception error)
            {
                var status = error switch
                {
                    System.Net.Http.HttpRequestException { StatusCode: { } code } => (int)code,
                    ArgumentException => 400,
                    OperationCanceledException => 504,
                    _ => 502,
                };
                try { args.Response = sender.Environment.CreateWebResourceResponse(null, status, "Artwork unavailable", headers); }
                catch (Exception) { /* WebView may have closed. */ }
            }
            finally
            {
                try { deferral.Complete(); } catch (Exception) { /* WebView may have closed. */ }
            }
        }

        private void OnFirstNavigationCompleted(CoreWebView2 sender, CoreWebView2NavigationCompletedEventArgs args)
        {
            Language = AppLanguage.Current;
            if (!args.IsSuccess)
            {
                ShowRecovery(args.WebErrorStatus.ToString());
                return;
            }
            if (LaunchCover.Visibility == Visibility.Collapsed) return;
            // The transition overlays the first web frame and never gates input.
            if (args.IsSuccess && new UISettings().AnimationsEnabled)
            {
                RevealShell.Completed += (_, _) => LaunchCover.Visibility = Visibility.Collapsed;
                RevealShell.Begin();
                return;
            }
            LaunchCover.Visibility = Visibility.Collapsed;
        }

        private void EnsureBrowseInputRegistration()
        {
            if (_browseInputRegistration != null)
            {
                return;
            }

            _browseInputRegistration = ((App)Application.Current).InputRouter.Register(
                InputContext.BrowseWeb,
                PostBrowseInput);
            InputDiagnosticsLog.Write("input context entered BrowseWeb");
        }

        private void PostBrowseInput(InputEnvelope input)
        {
            if (RecoveryPanel.Visibility == Visibility.Visible)
            {
                if (input.Command == InputCommand.Accept && input.Phase == InputPhase.Pressed &&
                    ReferenceEquals(Frame?.Content, this))
                    RetryShellLoad();
                return;
            }
            if (_activeEdit != null)
            {
                if (input.Command == InputCommand.Back && input.Phase == InputPhase.Pressed)
                    _activeEdit.TrySetResult(null);
                return;
            }
            _webInput.Send(() =>
            {
                // The system keyboard can release focus after the inline editor
                // has already closed. Restore WebView focus before moving a card.
                if (input.Phase == InputPhase.Pressed && ShellWebView.FocusState == FocusState.Unfocused &&
                    ReferenceEquals(Frame?.Content, this) && !_playbackNavigationPending)
                    ShellWebView.Focus(FocusState.Programmatic);
                ShellWebView.CoreWebView2.PostWebMessageAsJson(WebHostInputMessageSerializer.Serialize(input));
            }, error =>
            {
                ShowRecovery("input-transport");
                InputDiagnosticsLog.Write(
                    "web input transport failed type=" + error.GetType().FullName +
                    " hresult=0x" + error.HResult.ToString("X8"));
            });
        }

        private async Task<string?> EditTextFieldAsync(string field, string value, EditorBounds bounds)
        {
            if (_activeEdit != null || bounds.Width <= 0 || bounds.Height <= 0 || !ReferenceEquals(Frame?.Content, this))
            {
                return null;
            }

#if DEBUG
            if (field == "search" && HarnessSession.ConsoleSearch is string query)
            {
                HarnessSession.Mark("console-search-input");
                return query;
            }
#endif
            var title = field switch
            {
                "serverUrl" => AppLanguage.Text("服务器地址", "Server address"),
                "port" => AppLanguage.Text("端口", "Port"),
                "alias" => AppLanguage.Text("显示名称", "Display name"),
                "username" => AppLanguage.Text("用户名", "Username"),
                "password" => AppLanguage.Text("密码", "Password"),
                "search" => AppLanguage.Text("搜索影片或剧集", "Search movies and shows"),
                _ => throw new ArgumentException("Unknown editor field.", nameof(field))
            };
            var password = field == "password"
                ? new PasswordBox { Password = value, PasswordRevealMode = PasswordRevealMode.Hidden }
                : null;
            var text = password == null
                ? new TextBox { Text = value, IsSpellCheckEnabled = false, IsTextPredictionEnabled = false }
                : null;
            if (text != null)
            {
                text.PlaceholderText = bounds.Placeholder;
                if (field == "port" || field == "serverUrl")
                {
                    var scope = new InputScope();
                    scope.Names.Add(new InputScopeName
                    {
                        NameValue = field == "port" ? InputScopeNameValue.Number : InputScopeNameValue.Url
                    });
                    text.InputScope = scope;
                }
            }
            if (password != null) password.PlaceholderText = bounds.Placeholder;

            // Use a real XAML text target for the system keyboard at the exact
            // location of the WebView input. No second form or confirmation.
            Control editor = (Control?)password ?? text!;
            Windows.UI.Xaml.Automation.AutomationProperties.SetName(editor, title);
            editor.RequestedTheme = ElementTheme.Dark;
            editor.HorizontalAlignment = HorizontalAlignment.Left;
            editor.VerticalAlignment = VerticalAlignment.Top;
            editor.Margin = new Thickness(bounds.X * ShellWebView.ActualWidth, bounds.Y * ShellWebView.ActualHeight, 0, 0);
            editor.MinWidth = editor.MinHeight = 0;
            editor.Width = bounds.Width * ShellWebView.ActualWidth;
            editor.Height = bounds.Height * ShellWebView.ActualHeight;
            editor.FontSize = bounds.FontSize > 0
                ? Math.Min(editor.Height, bounds.FontSize * ShellWebView.ActualHeight)
                : editor.Height / 2.85;
            editor.IsTextScaleFactorEnabled = false; // WebView already supplied the rendered size.
            // UWP TextBox and PasswordBox templates bind both ContentElement and
            // PlaceholderTextContentPresenter to Padding, not VerticalContentAlignment.
            var line = new TextBlock
            {
                Text = "Ag",
                FontFamily = editor.FontFamily,
                FontWeight = editor.FontWeight,
                FontSize = editor.FontSize,
                IsTextScaleFactorEnabled = false
            };
            line.Measure(new Windows.Foundation.Size(double.PositiveInfinity, double.PositiveInfinity));
            editor.Padding = new Thickness(0, InputPaneLayout.CenteredTextInset(editor.Height, line.DesiredSize.Height), 0, 0);
            editor.UseSystemFocusVisuals = false;
            editor.BorderThickness = new Thickness(0);
            var clear = new SolidColorBrush(Windows.UI.Colors.Transparent);
            editor.Background = editor.BorderBrush = clear;
            var foreground = new SolidColorBrush(Windows.UI.Colors.White);
            var hint = new SolidColorBrush(Windows.UI.Color.FromArgb(210, 235, 244, 255));
            editor.Foreground = foreground;
            foreach (var state in new[] { "", "Focused", "PointerOver" })
            {
                editor.Resources["TextControlForeground" + state] = foreground;
                editor.Resources["TextControlPlaceholderForeground" + state] = hint;
                editor.Resources["TextControlBackground" + state] = clear;
                editor.Resources["TextControlBorderBrush" + state] = clear;
            }

            var done = new TaskCompletionSource<string?>(TaskCreationOptions.RunContinuationsAsynchronously);
            var pane = InputPane.GetForCurrentView();
            void Commit() => done.TrySetResult(password?.Password ?? text?.Text);
            void OnKey(object sender, KeyRoutedEventArgs args)
            {
                if (args.Key == VirtualKey.Enter)
                {
                    args.Handled = true;
                    if (!args.KeyStatus.WasKeyDown) Commit();
                }
                else if (args.Key is VirtualKey.Escape or VirtualKey.GamepadB or VirtualKey.GoBack)
                {
                    args.Handled = true;
                    done.TrySetResult(null);
                }
            }
            // Move the WebView and its native editor as one surface without
            // resizing the viewport or reflowing the TV layout behind the keyboard.
            var originalMargin = ShellRoot.Margin;
            bool adjusted = false;
            void OnShowing(InputPane sender, InputPaneVisibilityEventArgs args)
            {
                var keyboard = args.OccludedRect;
                var origin = TransformToVisual(null).TransformPoint(new Windows.Foundation.Point(0, 0));
                var left = origin.X + editor.Margin.Left;
                ShellRoot.Margin = originalMargin;
                adjusted = false;
                if (keyboard.Height <= 0 || keyboard.Top <= 0 || keyboard.Right <= left ||
                    keyboard.Left >= left + editor.Width) return;

                var lift = InputPaneLayout.GetLift(ActualHeight, editor.Margin.Top, editor.Height, keyboard.Top - origin.Y);
                if (!lift.HasValue) return;
                ShellRoot.Margin = new Thickness(originalMargin.Left, originalMargin.Top - lift.Value,
                    originalMargin.Right, originalMargin.Bottom + lift.Value);
                args.EnsuredFocusedElementInView = true;
                adjusted = true;
            }
            async void OnHiding(InputPane sender, InputPaneVisibilityEventArgs args)
            {
                if (adjusted)
                {
                    ShellRoot.Margin = originalMargin;
                    args.EnsuredFocusedElementInView = true;
                }
                // Give the cancel key priority over the keyboard dismissal.
                await Dispatcher.RunAsync(CoreDispatcherPriority.Low, () => Commit());
            }
            void OnLostFocus(object sender, RoutedEventArgs args) => done.TrySetResult(null);

            _activeEdit = done;
            try
            {
                editor.PreviewKeyDown += OnKey;
                pane.Showing += OnShowing;
                pane.Hiding += OnHiding;
                ShellRoot.Children.Add(editor);
                ShellRoot.UpdateLayout();
                if (!editor.Focus(FocusState.Programmatic))
                    throw new InvalidOperationException("Could not focus the inline editor.");
                editor.LostFocus += OnLostFocus;
                if (text != null) text.SelectionStart = text.Text.Length;
                try
                {
                    // This editor is only registered on Windows.Xbox. A visible
                    // system keyboard need not report an occluded rectangle.
                    if (!pane.Visible && !pane.TryShow())
                    {
                        await Dispatcher.RunAsync(CoreDispatcherPriority.Normal, () =>
                        {
                            if (!done.Task.IsCompleted && !pane.Visible) pane.Visible = true;
                        });
                    }
                }
                catch (Exception ex)
                {
                    InputDiagnosticsLog.Write("text keyboard request failed " + ex.GetType().Name);
                }
                // End the native editor before the 10-minute web bridge deadline.
                using var timeout = new System.Threading.CancellationTokenSource(TimeSpan.FromMinutes(9));
                using var registration = timeout.Token.Register(() => done.TrySetResult(null));
                return await done.Task;
            }
            finally
            {
                pane.Showing -= OnShowing;
                pane.Hiding -= OnHiding;
                ShellRoot.Margin = originalMargin;
                editor.PreviewKeyDown -= OnKey;
                editor.LostFocus -= OnLostFocus;
                try
                {
                    pane.TryHide();
                }
                catch (Exception ex)
                {
                    InputDiagnosticsLog.Write("text keyboard dismissal failed " + ex.GetType().Name);
                }
                ShellRoot.Children.Remove(editor);
                ((App)Application.Current).InputRouter.ResetInputState();
                _activeEdit = null;
                if (ReferenceEquals(Frame?.Content, this) && _webInputReady)
                    ShellWebView.Focus(FocusState.Programmatic);
            }
        }

        private void ShellWebView_OnNavigationStarting(
            CoreWebView2 sender,
            CoreWebView2NavigationStartingEventArgs args)
        {
#if DEBUG
            HarnessSession.Mark(sender == ShellWebView.CoreWebView2 ? "web-starting" : "web-starting-distinct-wrapper");
#endif
            if (!NoiraWebBridge.IsAllowedSource(args.Uri, _webAppSource))
            {
#if DEBUG
                HarnessSession.Mark("web-origin-rejected");
#endif
                args.Cancel = true;
                return;
            }
            _document++;
            MarkWebInputNotReady();
            AwaitWebReady(playbackReturn: false);
            InputDiagnosticsLog.Write("web input transport not-ready");
        }

        private void MarkWebInputNotReady()
        {
            _activeEdit?.TrySetResult(null);
            _webInput.Close();
            ((App)Application.Current).InputRouter.ResetInputState();
        }

        private int AwaitWebReady(bool playbackReturn)
        {
            int generation = _webInput.Begin(playbackReturn);
            _ = CheckReadyAsync(generation);
            return generation;
        }

        internal void SuspendReadyCheck() => _webInput.ResetTimer();

        internal void ResumeReadyCheck()
        {
            if (_webInput.Waiting) _ = CheckReadyAsync(_webInput.ResetTimer());
        }

        private async Task CheckReadyAsync(int generation)
        {
            await Task.Delay(TimeSpan.FromSeconds(_webInput.Returning ? 8 : 30));
            if (_webInput.Expire(generation)) ShowRecovery("web-ready-timeout");
        }

        internal void UpdateGamepadPresence(bool connected)
        {
            if (!_webInputReady || AnalyticsInfo.VersionInfo.DeviceFamily != "Windows.Xbox") return;
            _webInput.Send(() => ShellWebView.CoreWebView2.PostWebMessageAsJson(
                Wire.Serialize(new Wire.HostPresenceEvent { Connected = connected })), _ => ShowRecovery("input-transport"));
        }

        private void TryPostHomeNavigationRequested()
        {
            if (!_homeNavigationRequested || !_webInputReady)
            {
                return;
            }

            _webInput.Send(() =>
            {
                ShellWebView.CoreWebView2.PostWebMessageAsJson(ActivatedHomeMessage);
                _homeNavigationRequested = false;
                ShellWebView.Focus(FocusState.Programmatic);
            }, _ => ShowRecovery("home-transport"));
        }

        private async void ShellWebView_OnWebMessageReceived(
            CoreWebView2 sender,
            CoreWebView2WebMessageReceivedEventArgs args)
        {
            if (RecoveryPanel.Visibility == Visibility.Visible) return;
            var document = _document;
            try
            {
                await HandleWebMessageAsync(sender, args, document);
            }
            catch (Exception error)
            {
                if (document == _document) ShowRecovery(error.GetType().Name);
            }
        }

        private async Task HandleWebMessageAsync(CoreWebView2 sender, CoreWebView2WebMessageReceivedEventArgs args, int document)
        {
            if (TryHandleHostControlMessage(args.Source, args.WebMessageAsJson))
            {
                return;
            }

            var result = await _webBridge.HandleAsync(
                args.Source,
                _webAppSource,
                args.WebMessageAsJson);
            if (document != _document) return;
            if (result.PlaybackRequest == null)
            {
                sender.PostWebMessageAsJson(result.ResponseJson);
                return;
            }

            if (_playbackLaunchInFlight || _playbackNavigationPending)
            {
                sender.PostWebMessageAsJson(result.PlaybackNavigationFailedResponseJson);
                return;
            }

            var launch = result.PlaybackRequest;
#if DEBUG
            if (HarnessSession.Remote)
            {
                if (launch.ItemId != HarnessSession.Item || launch.MediaSourceId != HarnessSession.Source)
                {
                    HarnessSession.Mark("selection-failed");
                    sender.PostWebMessageAsJson(result.PlaybackNavigationFailedResponseJson);
                    return;
                }
                var confirmed = HarnessSession.ConfirmedStartTicks;
                if (!HarnessSession.Replaying && (launch.StartPositionTicks > 0 || confirmed > 0))
                {
                    if (!SavedHarnessProgress.CanRestart(HarnessSession.LastTestTicks, launch.StartPositionTicks,
                        HarnessSession.RequiresLogin ? null : ApplicationData.Current.LocalSettings.Values,
                        _webBridge.HarnessAccountId, launch.ItemId, launch.MediaSourceId, confirmed))
                    {
                        HarnessSession.Mark("progress-failed " + launch.StartPositionTicks);
                        sender.PostWebMessageAsJson(result.PlaybackNavigationFailedResponseJson);
                        return;
                    }
                    // Keep an explicitly resumed QA test on its own excerpt, including on repeats.
                    launch = launch.ForRetry(confirmed);
                    if (confirmed > 0) HarnessSession.Mark("confirmed-start " + launch.StartPositionTicks);
                }
            }
#endif
            _playbackLaunchInFlight = true;
#if DEBUG
            if (HarnessSession.Replaying)
            {
                HarnessSession.Mark("replay-request " + launch.StartPositionTicks);
                if (launch.StartPositionTicks <= 0 || Math.Abs(launch.StartPositionTicks - HarnessSession.ExpectedResume) > TimeSpan.FromSeconds(2).Ticks)
                {
                    HarnessSession.Mark("replay-request-failed");
                    _playbackLaunchInFlight = false;
                    sender.PostWebMessageAsJson(result.PlaybackNavigationFailedResponseJson);
                    return;
                }
            }
            HarnessSession.Mark("bridge");
#endif
            _playbackReturnObserved = false;
            _playbackTeardownCompleted = false;
            PlaybackPage.TeardownCompleted += PlaybackPage_OnTeardownCompleted;
            try
            {
                await Dispatcher.RunAsync(
                    CoreDispatcherPriority.Normal,
                    () =>
                    {
#if DEBUG
                        if (HarnessSession.FailNavigation) throw new InvalidOperationException("Injected navigation failure");
#endif
                        if (document != _document || !ReferenceEquals(Frame?.Content, this)) return;
                        _playbackNavigationPending = Frame.Navigate(
                            typeof(PlaybackPage),
                            launch);
                    });
            }
            catch (Exception ex)
            {
#if DEBUG
                HarnessSession.Mark("navigation-failed " + ex.GetType().Name + " " + ex.HResult.ToString("X8"));
#endif
                PlaybackDiagnosticsLog.WriteLine(
                    "Native playback navigation failed stage=frame.navigate type=" +
                    ex.GetType().FullName +
                    " hresult=0x" + ex.HResult.ToString("X8", CultureInfo.InvariantCulture));
                _playbackNavigationPending = false;
            }
            finally
            {
                _playbackLaunchInFlight = false;
                NotifySessionExpired();
            }

            if (!_playbackNavigationPending)
            {
                PlaybackPage.TeardownCompleted -= PlaybackPage_OnTeardownCompleted;
            }

            if (document != _document) return;
            sender.PostWebMessageAsJson(
                _playbackNavigationPending
                    ? result.ResponseJson
                    : result.PlaybackNavigationFailedResponseJson);
        }

        private bool TryHandleHostControlMessage(string source, string messageJson)
        {
            if (!WebHostControlMessage.TryParse(messageJson, out var message))
            {
                return false;
            }

            if (!NoiraWebBridge.IsAllowedSource(source, _webAppSource))
            {
                return true;
            }

            if (message.Command == WebHostControlCommand.Ready)
            {
                if (message.InputVersion != Wire.InputVersion)
                {
                    ShowRecovery("web-input-version");
                    return true;
                }

                if (!_webInput.Acknowledge(message.ReturnId)) return true;
                ((App)Application.Current).InputRouter.ResetInputState();
                UpdateGamepadPresence(((App)Application.Current).GamepadConnected);
                TryPostHomeNavigationRequested();
                InputDiagnosticsLog.Write("web input transport ready");
                InputDiagnosticsLog.Write($"layout xaml={ActualWidth}x{ActualHeight} " +
                    $"scale={XamlRoot?.RasterizationScale} css={message.ViewportWidth}x{message.ViewportHeight}");
                return true;
            }

            if (message.Command == WebHostControlCommand.NativeBack)
            {
                if (Frame.CanGoBack)
                {
                    Frame.GoBack();
                }
                else
                {
                    InputDiagnosticsLog.Write("native back reached root");
                }
                return true;
            }

            return false;
        }

        private void PlaybackPage_OnTeardownCompleted(object? sender, EventArgs e)
        {
            PlaybackPage.TeardownCompleted -= PlaybackPage_OnTeardownCompleted;
            _returnMessage = new();
            if (sender is PlaybackPage page)
            {
                _returnMessage.PlaybackId = page.PlaybackId;
                if (page.ResumeAfterLogin) _returnMessage.ResumeAfterLogin = true;
                if (page.ChangedRoute is { } session)
                    _returnMessage.RouteDirectory = _webBridge.RefreshRoute(session);
                if (page.ReturnProgress is { } progress)
                {
#if DEBUG
                    if (HarnessSession.Active && !HarnessSession.Replaying)
                        HarnessSession.ExpectedResume = progress.PositionTicks;
#endif
                    _returnMessage.ItemId = progress.ItemId;
                    _returnMessage.MediaSourceId = progress.MediaSourceId;
                    _returnMessage.PositionTicks = progress.PositionTicks;
                    _returnMessage.Completed = page.PlaybackCompleted;
                    _ = _webBridge.RememberStopAsync(_returnMessage, page.StopReport);
                    if (page.PlaybackId is { Length: > 0 } id)
                        _ = PublishReportResultAsync(page.StopReport, id, _document);
                }
            }
            _playbackTeardownCompleted = true;
            TryPostPlaybackReturned();
        }

        // Independent of the navigation ACK: neither a slow POST nor a lost receipt blocks return.
        private async Task PublishReportResultAsync(Task<string> report, string id, int document)
        {
            try
            {
#if DEBUG
                // Capture the issuing open before a delayed POST overlaps the next playback.
                var phase = HarnessSession.Remote && HarnessSession.SeekTargets.Length == 0
                    ? (HarnessSession.Replaying ? " replay" : " play") : "";
#endif
                var outcome = await report;
                if (document != _document) return;
#if DEBUG
                HarnessSession.Mark("stop-report " + outcome + phase);
#endif
                ShellWebView.CoreWebView2?.PostWebMessageAsJson(Wire.Serialize(
                    new Wire.HostPlaybackReportEvent { PlaybackId = id, Outcome = outcome }));
            }
            catch (Exception error)
            {
                PlaybackDiagnosticsLog.WriteLine("Stop receipt unavailable " + error.GetType().Name);
            }
        }

        private async void TryPostPlaybackReturned()
        {
            if (
                !_playbackNavigationPending ||
                !_playbackReturnObserved ||
                !_playbackTeardownCompleted ||
                RecoveryPanel.Visibility == Visibility.Visible ||
                _playbackReturnNotificationInFlight)
            {
                return;
            }

            var document = _document;
            _playbackReturnNotificationInFlight = true;
            try
            {
                for (
                    var attempt = 0;
                    attempt < PlaybackReturnNotificationMaxAttempts && _playbackNavigationPending;
                    attempt++)
                {
                    try
                    {
                        if (document != _document) return;
                        await ShellWebView.EnsureCoreWebView2Async();
                        if (document != _document) return;
                        var core = ShellWebView.CoreWebView2;
                        if (core == null)
                        {
                            throw new InvalidOperationException(
                                "CoreWebView2 is unavailable for playback return notification.");
                        }

                        _returnMessage.ReturnId = AwaitWebReady(playbackReturn: true);
                        core.PostWebMessageAsJson(Wire.Serialize(
                            _returnMessage));
                        _returnMessage = new();
                        _playbackNavigationPending = false;
                        NotifySessionExpired();
                        _playbackReturnObserved = false;
                        _playbackTeardownCompleted = false;
                        ShellWebView.Focus(FocusState.Programmatic);
#if DEBUG
                        _ = HarnessSession.CheckReturnAsync(core, PostBrowseInput);
#endif
                        return;
                    }
                    catch (Exception ex)
                    {
                        PlaybackDiagnosticsLog.WriteLine(
                            "Playback return notification attempt " + (attempt + 1) + " failed " +
                            ex.GetType().FullName + " " + ex.HResult.ToString("X8"));
                    }

                    if (
                        attempt + 1 < PlaybackReturnNotificationMaxAttempts &&
                        _playbackNavigationPending)
                    {
                        await Task.Delay(TimeSpan.FromMilliseconds(100 * (1 << attempt)));
                    }
                }
            }
            finally
            {
                _playbackReturnNotificationInFlight = false;
                if (document == _document && _playbackNavigationPending && _playbackTeardownCompleted)
                    ShowRecovery("playback-return");
            }
        }

#if DEBUG
        private async Task<bool> TryRunDevelopmentPlaybackCommandAsync()
        {
            try
            {
                var item = await ApplicationData.Current.LocalFolder.TryGetItemAsync(DevelopmentCommandFileName);
                var file = item as StorageFile;
                if (file == null)
                {
                    return false;
                }

                var json = await FileIO.ReadTextAsync(file);
                if (!DevelopmentNavigationCommand.TryParseJson(json, out var command, out _) ||
                    command == null ||
                    command.Route != "quality-run")
                {
                    return false;
                }

                await file.DeleteAsync(StorageDeleteOption.PermanentDelete);
                Frame.Navigate(
                    typeof(PlaybackPage),
                    PlaybackLaunchRequest.FromDevelopmentQualityRun(command, DateTimeOffset.UtcNow));
                return true;
            }
            catch (Exception ex)
            {
                PlaybackDiagnosticsLog.WriteLine(
                    "Development playback command failed " + ex.GetType().FullName + " " + ex.Message);
                return false;
            }
        }
#endif
    }
}
