using System;
using System.Globalization;
using System.Threading.Tasks;
using Microsoft.Web.WebView2.Core;
using NoiraPlayer.App.Input;
using NoiraPlayer.App.Navigation;
using NoiraPlayer.App.Services;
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
        private const string PlaybackReturnedMessage =
            "{\"type\":\"host.lifecycle\",\"event\":\"playback-returned\"}";
        private const string ActivatedHomeMessage =
            "{\"type\":\"host.lifecycle\",\"event\":\"activated-home\"}";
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
        private bool _webInputReady;
        private bool _homeNavigationRequested;
        private TaskCompletionSource<string?>? _activeEdit;

        public MainPage()
        {
            InitializeComponent();
            // SplashScreen has a 120-unit mark viewport within its 620-unit canvas.
            // Match the WebView loading state even before bootstrap reports the device.
            LaunchCover.SizeChanged += (_, args) =>
                LaunchMark.Width = Math.Clamp(args.NewSize.Width * 110 / 1920, 48, 120) * 620 / 120;
            if (AnalyticsInfo.VersionInfo.DeviceFamily == "Windows.Xbox")
            {
                _webBridge.EditTextField = EditTextFieldAsync;
            }
            PlaybackDiagnosticsLog.WriteBuildMarker(typeof(MainPage));
            NavigationCacheMode = NavigationCacheMode.Required;
            Loaded += MainPage_OnLoaded;
            Unloaded += MainPage_OnUnloaded;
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

        private async void MainPage_OnLoaded(object sender, RoutedEventArgs e)
        {
            EnsureBrowseInputRegistration();
            await InitializeWebViewAsync();
            TryPostHomeNavigationRequested();
            TryPostPlaybackReturned();
        }

        private void MainPage_OnUnloaded(object sender, RoutedEventArgs e)
        {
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

            _webViewInitialized = true;
            await ShellWebView.EnsureCoreWebView2Async();
            var core = ShellWebView.CoreWebView2;
            if (core == null)
            {
                return;
            }

            core.Settings.AreDefaultContextMenusEnabled = false;
            core.Settings.IsStatusBarEnabled = false;
            core.Settings.IsPasswordAutosaveEnabled = false;
            core.Settings.IsGeneralAutofillEnabled = false;
            core.SetVirtualHostNameToFolderMapping(
                PackagedWebAppHostName,
                PackagedWebAppFolderName,
                CoreWebView2HostResourceAccessKind.Deny);
            core.WebMessageReceived += ShellWebView_OnWebMessageReceived;
            core.NavigationStarting += ShellWebView_OnNavigationStarting;
            core.NavigationCompleted += OnFirstNavigationCompleted;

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
                    if (args.IsSuccess && core.Source == PackagedWebAppUrl)
                        await HarnessSession.DriveAsync(core);
                };
            }
            else
#endif
            {
                _webAppSource = await WebViewSourceResolver.ResolveAsync(new Uri(PackagedWebAppUrl));
            }
            ShellWebView.Source = _webAppSource;
            ShellWebView.Focus(FocusState.Programmatic);
        }

        private void OnFirstNavigationCompleted(CoreWebView2 sender, CoreWebView2NavigationCompletedEventArgs args)
        {
            sender.NavigationCompleted -= OnFirstNavigationCompleted;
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
            var core = ShellWebView.CoreWebView2;
            if (_activeEdit != null)
            {
                if (input.Command == InputCommand.Back && input.Phase == InputPhase.Pressed)
                    _activeEdit.TrySetResult(null);
                return;
            }
            if (!_webInputReady || core == null)
            {
                return;
            }

            try
            {
                // The system keyboard can release focus after the inline editor
                // has already closed. Restore WebView focus before moving a card.
                if (input.Phase == InputPhase.Pressed && ShellWebView.FocusState == FocusState.Unfocused &&
                    ReferenceEquals(Frame?.Content, this) && !_playbackNavigationPending)
                    ShellWebView.Focus(FocusState.Programmatic);
                core.PostWebMessageAsJson(WebHostInputMessageSerializer.Serialize(input));
            }
            catch (Exception error)
            {
                MarkWebInputNotReady();
                InputDiagnosticsLog.Write(
                    "web input transport failed type=" + error.GetType().FullName +
                    " hresult=0x" + error.HResult.ToString("X8"));
            }
        }

        private async Task<string?> EditTextFieldAsync(string field, string value, EditorBounds bounds)
        {
            if (_activeEdit != null || bounds.Width <= 0 || bounds.Height <= 0 || !ReferenceEquals(Frame?.Content, this))
            {
                return null;
            }

            var title = field switch
            {
                "serverUrl" => "服务器地址",
                "port" => "端口",
                "username" => "用户名",
                "password" => "密码",
                "search" => "搜索影片或剧集",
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
            editor.FontSize = editor.Height / 2.85;
            editor.Padding = new Thickness(editor.FontSize * .7, 0, editor.FontSize * .4, 0);
            editor.CornerRadius = new CornerRadius(editor.Height * .23);
            editor.Background = new SolidColorBrush(Windows.UI.Color.FromArgb(255, 28, 25, 47));
            editor.BorderBrush = new SolidColorBrush(Windows.UI.Color.FromArgb(255, 165, 142, 255));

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
            MarkWebInputNotReady();
            InputDiagnosticsLog.Write("web input transport not-ready");
        }

        private void MarkWebInputNotReady()
        {
            _activeEdit?.TrySetResult(null);
            _webInputReady = false;
            ((App)Application.Current).InputRouter.ResetInputState();
        }

        private void TryPostHomeNavigationRequested()
        {
            if (!_homeNavigationRequested)
            {
                return;
            }

            var core = ShellWebView.CoreWebView2;
            if (core == null)
            {
                return;
            }

            core.PostWebMessageAsJson(ActivatedHomeMessage);
            _homeNavigationRequested = false;
            ShellWebView.Focus(FocusState.Programmatic);
        }

        private async void ShellWebView_OnWebMessageReceived(
            CoreWebView2 sender,
            CoreWebView2WebMessageReceivedEventArgs args)
        {
            if (TryHandleHostControlMessage(args.Source, args.WebMessageAsJson))
            {
                return;
            }

            var result = await _webBridge.HandleAsync(
                args.Source,
                _webAppSource,
                args.WebMessageAsJson);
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
                if (launch.ItemId != HarnessSession.Item ||
                    (!string.IsNullOrEmpty(launch.MediaSourceId) && launch.MediaSourceId != HarnessSession.Source))
                {
                    HarnessSession.Mark("selection-failed");
                    sender.PostWebMessageAsJson(result.PlaybackNavigationFailedResponseJson);
                    return;
                }
                if (launch.StartPositionTicks > 0)
                {
                    if (HarnessSession.LastTestTicks <= 0 ||
                        Math.Abs(launch.StartPositionTicks - HarnessSession.LastTestTicks) > TimeSpan.FromSeconds(2).Ticks)
                    {
                        HarnessSession.Mark("progress-failed " + launch.StartPositionTicks);
                        sender.PostWebMessageAsJson(result.PlaybackNavigationFailedResponseJson);
                        return;
                    }
                    // Replay the same time window only for the harness's own prior stop.
                    launch = new PlaybackLaunchRequest(launch.ItemId, launch.ItemName, 0, launch.MediaSourceId, launch.RuntimeTicks);
                }
            }
#endif
            _playbackLaunchInFlight = true;
#if DEBUG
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
            }

            if (!_playbackNavigationPending)
            {
                PlaybackPage.TeardownCompleted -= PlaybackPage_OnTeardownCompleted;
            }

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
                if (message.InputVersion != 1)
                {
                    InputDiagnosticsLog.Write("web input transport rejected version");
                    return true;
                }

                ((App)Application.Current).InputRouter.ResetInputState();
                _webInputReady = true;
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
            _playbackTeardownCompleted = true;
            TryPostPlaybackReturned();
        }

        private async void TryPostPlaybackReturned()
        {
            if (
                !_playbackNavigationPending ||
                !_playbackReturnObserved ||
                !_playbackTeardownCompleted ||
                _playbackReturnNotificationInFlight)
            {
                return;
            }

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
                        await ShellWebView.EnsureCoreWebView2Async();
                        var core = ShellWebView.CoreWebView2;
                        if (core == null)
                        {
                            throw new InvalidOperationException(
                                "CoreWebView2 is unavailable for playback return notification.");
                        }

                        core.PostWebMessageAsJson(PlaybackReturnedMessage);
                        _playbackNavigationPending = false;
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
                            ex.GetType().FullName + " " + ex.Message);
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
