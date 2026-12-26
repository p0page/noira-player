using System;
using System.Collections.Generic;
using System.Linq;
using System.Net.Http;
using System.Threading;
using System.Threading.Tasks;
using NoiraPlayer.App.Playback;
using NoiraPlayer.App.Services;
using NoiraPlayer.Core.Contracts;
using NoiraPlayer.Core.Emby;
using NoiraPlayer.Core.Input;
using NoiraPlayer.Core.Playback;
using Windows.System;
using Windows.UI.Core;
using Windows.UI.Xaml;
using Windows.UI.Xaml.Controls;
using Windows.UI.Xaml.Media;
using Windows.UI.Xaml.Input;
using NoiraPlayer.App.Storage;

namespace NoiraPlayer.App.Views;

public sealed partial class PlaybackPage
{
    private (EmbyApiClient Client, EmbySession Session)? _openingRoute;
    private Wire.SavedServer? _routeServer;
    private string _routeRevision = "";
    private readonly List<(Button Button, Func<Task> Select)> _routeMenuEntries = new();
    private bool _replacingRoute => _playback.PendingRoute != null;
    private PlaybackTransportFocusTarget _menuOrigin = PlaybackTransportFocusTarget.Route;
    private bool _routeMenuOpen => RouteMenuLayer.Visibility == Visibility.Visible;
    internal EmbySession? ChangedRoute { get; private set; }

    private static string RouteName(Wire.ServerRoute route) =>
        route.Alias.Length > 0 ? route.Alias : new Uri(route.Url).Authority;

    private void LoadRoutes()
    {
#if DEBUG
        if (HarnessSession.Active && !HarnessSession.TestRoute) return;
#endif
        if (_session == null || _launchRequest == null || _launchRequest.IsQualityRun) return;
        var directory = new Wire.BootstrapResult
        {
            Session = new Wire.SessionBootstrap
            {
                ServerUrl = _session.ServerUrl, UserId = _session.UserId, UserName = _session.UserName
            }
        };
        _sessionStore.Describe(directory);
        _routeRevision = directory.Revision!;
        _routeServer = directory.Servers?.FirstOrDefault(s => s.Id == directory.ActiveServerId &&
            s.ServerUrl == _session.ServerUrl);
    }

#if DEBUG
    private long _harnessRouteResume;

    private async Task VerifyHarnessRoutesAsync()
    {
        if (_routeServer?.Routes is not { Count: 2 } || _session == null) throw new InvalidOperationException();
        var original = _session;
        foreach (var stage in new[] { "outbound", "home" })
        {
            var next = _routeServer!.Routes!.Single(r => r.Url != _session.ServerUrl);
            var before = _orchestrator.CurrentDescriptor ?? throw new InvalidOperationException();
            ShowRoutes();
            if (!_routeMenuOpen) throw new InvalidOperationException();
            _harnessRouteResume = 0;
            await ChooseRouteAsync(next);
            // Sample after the first rendered frames, as on a normal reopen.
            await Task.Delay(500);
            var current = _orchestrator.CurrentDescriptor;
            if (_session.ServerUrl != next.Url || !original.SharesLoginWith(_session) ||
                current?.MediaSource.Id != before.MediaSource.Id || current.AudioStreamIndex != before.AudioStreamIndex ||
                current.SubtitleStreamIndex != before.SubtitleStreamIndex ||
                _orchestrator.State != PlaybackState.Playing || !TryReadQualityRunMetrics(out var first))
                throw new InvalidOperationException();
            var drift = TimeSpan.FromMilliseconds(250).Ticks;
            if (_harnessRouteResume <= 0 || first.RenderedVideoFrames <= 0 ||
                Math.Abs(first.AudioClockTicks - _harnessRouteResume) > TimeSpan.FromSeconds(2).Ticks ||
                Math.Abs(first.VideoPositionTicks - _harnessRouteResume) > TimeSpan.FromSeconds(2).Ticks ||
                Math.Abs(first.AudioClockTicks - first.VideoPositionTicks) > drift)
                throw new InvalidOperationException();
            HarnessSession.Mark($"route-open {stage} {_harnessRouteResume} {first.AudioClockTicks}");
            var interval = System.Diagnostics.Stopwatch.StartNew();
            await Task.Delay(2500);
            if (!TryReadQualityRunMetrics(out var last) || last.VideoPositionTicks <= first.VideoPositionTicks ||
                Math.Abs(last.AudioClockTicks - last.VideoPositionTicks) > drift ||
                Math.Abs(last.VideoPositionTicks - first.VideoPositionTicks - interval.Elapsed.Ticks) > TimeSpan.FromMilliseconds(400).Ticks ||
                Math.Abs(last.AudioClockTicks - first.AudioClockTicks - interval.Elapsed.Ticks) > TimeSpan.FromMilliseconds(400).Ticks ||
                last.AudioClockTicks <= first.AudioClockTicks || last.RenderedVideoFrames <= first.RenderedVideoFrames)
                throw new InvalidOperationException();
            HarnessSession.Mark($"route-verified {stage} {last.AudioClockTicks}");
        }
        if (_session.ServerUrl != original.ServerUrl) throw new InvalidOperationException();
    }
#endif

    private void Route_OnClick(object sender, RoutedEventArgs args) => ShowRoutes();

    private void ShowRoutes()
    {
        if (_routeMenuOpen || _leaving || !RouteButton.IsEnabled ||
            _routeServer?.Routes is not { Count: > 1 } routes) return;
        if (OfferRenewal(PlaybackTransportFocusTarget.Route)) return;
        _menuOrigin = PlaybackTransportFocusTarget.Route;
        RouteMenuTitle.Text = AppLanguage.Text("切换线路", "Switch route");
        var resources = Application.Current.Resources;
        RouteMenuRows.Children.Clear();
        _routeMenuEntries.Clear();
        RouteMenuStatus.Visibility = Visibility.Collapsed;
        Button? selected = null;
        foreach (var route in routes)
        {
            var current = route.Url == _routeServer.ServerUrl;
            var label = new StackPanel { Spacing = 3 };
            label.Children.Add(new TextBlock
            {
                Text = RouteName(route), FontSize = 19, TextTrimming = TextTrimming.CharacterEllipsis
            });
            label.Children.Add(new TextBlock
            {
                Text = route.Url, FontSize = 16, Foreground = (Brush)resources["PlaybackSecondaryBrush"],
                TextWrapping = TextWrapping.Wrap, MaxLines = 2, TextTrimming = TextTrimming.CharacterEllipsis
            });
            var content = new Grid { ColumnSpacing = 12 };
            content.ColumnDefinitions.Add(new ColumnDefinition());
            content.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
            content.Children.Add(label);
            var button = AddRouteOption(content, () => ChooseRouteAsync(route));
            if (current)
            {
                selected = button;
                var mark = new SymbolIcon(Symbol.Accept);
                Grid.SetColumn(mark, 1);
                content.Children.Add(mark);
            }
            Windows.UI.Xaml.Automation.AutomationProperties.SetName(button, RouteName(route) +
                (current ? AppLanguage.Text("，当前线路", ", current route") : "") + " " + route.Url);
        }
        OpenRouteMenu(selected);
    }

    // Expiry alone never opens a modal or disturbs playback.
    private bool OfferRenewal(PlaybackTransportFocusTarget origin)
    {
        if (_leaving || _session == null || !SessionRecovery.Shared.IsExpired(_session.LocalAccountId)) return false;
        if (_moreVisible) CloseMoreDrawer();
        _menuOrigin = origin;
        RouteMenuRows.Children.Clear();
        _routeMenuEntries.Clear();
        RouteMenuTitle.Text = AppLanguage.Text("需要重新登录", "Sign in again");
        RouteMenuStatus.Text = AppLanguage.Text("登录已失效。重新登录将退出播放器，登录成功后从当前位置继续。",
            "Signing in leaves the player. Playback resumes here after sign-in.");
        RouteMenuStatus.Visibility = Visibility.Visible;
        var cancel = AddRouteOption(new TextBlock { Text = AppLanguage.Text("取消", "Cancel") },
            () => { CloseRouteMenu(); return Task.CompletedTask; });
        AddRouteOption(new TextBlock { Text = AppLanguage.Text("重新登录并继续", "Sign in and resume") }, () =>
        {
            if (!_routeMenuOpen || _leaving) return Task.CompletedTask;
            CloseRouteMenu();
            ResumeAfterLogin = true;
            return StopAndReturnAsync();
        });
        OpenRouteMenu(cancel);
        return true;
    }

    private Button AddRouteOption(UIElement content, Func<Task> select)
    {
        // Use the styles already resolved by XAML. Under NativeAOT the untyped
        // resource lookup can return a projection that cannot be cast to Style.
        var layer = new Image { Style = InfoButtonFocus.Style };
        var button = new Button { Style = InfoButton.Style, Content = content };
        button.GotFocus += (_, _) => SetMoreDrawerControlVisual(button, layer, true);
        button.LostFocus += (_, _) => SetMoreDrawerControlVisual(button, layer, false);
        button.Click += async (_, _) =>
        {
            // A queued activation can outlive the menu that created it.
            if (!_leaving && _routeMenuOpen && _routeMenuEntries.Any(entry => entry.Button == button))
                await select();
        };
        var row = new Grid();
        row.Children.Add(layer);
        row.Children.Add(button);
        RouteMenuRows.Children.Add(row);
        _routeMenuEntries.Add((button, select));
        return button;
    }

    private void ShowRouteSources(string routeId, IReadOnlyList<EmbyMediaSource> sources, string? confirmedUrl)
    {
        RouteMenuTitle.Text = AppLanguage.Text("选择目标线路片源", "Choose a version");
        RouteMenuStatus.Text = AppLanguage.Text("目标线路缺少当前片源。选择后切换，返回则保留原线路。",
            "Current version unavailable. Choose one to switch or go back to keep the current route.");
        RouteMenuStatus.Visibility = Visibility.Visible;
        RouteMenuRows.Children.Clear();
        _routeMenuEntries.Clear();
        foreach (var source in sources)
        {
            var name = CreateSourceLabel(source);
            var button = AddRouteOption(new TextBlock { Text = name, FontSize = 19, TextWrapping = TextWrapping.Wrap },
                async () =>
                {
                    if (!_routeMenuOpen || _leaving || OfferRenewal(PlaybackTransportFocusTarget.Route)) return;
                    CloseRouteMenu();
                    // Recheck the directory and get fresh URLs after the user decides.
                    await RunPlaybackCommandAsync(() => SwitchRouteAsync(routeId, source.Id, confirmedUrl), route: true);
                });
            Windows.UI.Xaml.Automation.AutomationProperties.SetName(button, name);
        }
        OpenRouteMenu(null);
    }

    private void OpenRouteMenu(Button? selected)
    {
        // The user may hide the controls or open another drawer while the
        // network request is pending. Never focus a child of a hidden overlay.
        if (!_overlayVisible || _moreVisible) ShowOverlay(false);
        RouteMenuLayer.Visibility = Visibility.Visible;
        RouteMenuLayer.UpdateLayout();
        var entry = selected ?? _routeMenuEntries[0].Button;
        if (!TryFocusMoreDrawerControl(entry))
            _ = Dispatcher.RunAsync(CoreDispatcherPriority.Normal, () =>
            {
                if (_routeMenuOpen && _routeMenuEntries.Any(item => item.Button == entry))
                    TryFocusMoreDrawerControl(entry);
            });
        _overlayIdle.Reset();
    }

    private void CloseRouteMenu_OnClick(object sender, RoutedEventArgs args) => CloseRouteMenu();

    private void CloseRouteMenu()
    {
        RouteMenuLayer.Visibility = Visibility.Collapsed;
        if (!_leaving && _overlayVisible)
            FocusTransportTarget(IsTransportTargetEnabled(_menuOrigin) ? _menuOrigin : GetDefaultTransportFocusTarget());
        _overlayIdle.Restart();
    }

    private async Task ChooseRouteAsync(Wire.ServerRoute route)
    {
        if (_leaving || !_routeMenuOpen) return;
        if (route.Url != _routeServer?.ServerUrl && OfferRenewal(PlaybackTransportFocusTarget.Route)) return;
        CloseRouteMenu();
        if (route.Url != _routeServer?.ServerUrl)
            await RunPlaybackCommandAsync(() => SwitchRouteAsync(route.Id), route: true);
        else if (_playback.SwitchingRoute)
            await RunPlaybackCommandAsync(KeepCurrentRouteAsync, opening: true, route: true);
    }

    private async Task KeepCurrentRouteAsync()
    {
        // A → B → A is cancellation even if A still has the check mark.
        if (!await RestoreCommittedRouteAsync(_playback.OpenToken) || _leaving) return;
        var retry = _playback.CanRetry && (_retryAvailable || _orchestrator.State == PlaybackState.Failed);
        if (retry &&
            !_suspended && _session != null && !SessionRecovery.Shared.IsExpired(_session.LocalAccountId))
        {
            await RetryItemAsync(null);
            return;
        }
        UpdateStatus(retry ? PlaybackState.Failed : _orchestrator.State);
        RefreshAfterSwitch();
    }

    private static bool IsRouteMenuKey(VirtualKey key) => key is
        VirtualKey.Up or VirtualKey.Down or VirtualKey.GamepadDPadUp or VirtualKey.GamepadDPadDown or
        VirtualKey.GamepadLeftThumbstickUp or VirtualKey.GamepadLeftThumbstickDown or
        VirtualKey.Enter or VirtualKey.Space or VirtualKey.GamepadA or
        VirtualKey.Escape or VirtualKey.GoBack or VirtualKey.GamepadB;

    private async Task HandleRouteMenuKeyAsync(VirtualKey key, InputPhase phase)
    {
        if (!IsRouteMenuKey(key) || phase == InputPhase.Released) return;
        var focused = FocusManager.GetFocusedElement();
        var index = _routeMenuEntries.FindIndex(entry => ReferenceEquals(entry.Button, focused));
        if (key is VirtualKey.Escape or VirtualKey.GoBack or VirtualKey.GamepadB)
        {
            if (phase == InputPhase.Pressed) CloseRouteMenu();
        }
        else if (key is VirtualKey.Enter or VirtualKey.Space or VirtualKey.GamepadA)
        {
            if (phase == InputPhase.Pressed && index >= 0)
                await _routeMenuEntries[index].Select();
        }
        else
        {
            var up = key is VirtualKey.Up or VirtualKey.GamepadDPadUp or VirtualKey.GamepadLeftThumbstickUp;
            var next = Math.Clamp(index + (up ? -1 : 1), 0, _routeMenuEntries.Count - 1);
            TryFocusMoreDrawerControl(_routeMenuEntries[next].Button);
        }
    }

    private async Task SwitchRouteAsync(string routeId, string? chosenSource = null, string? confirmedUrl = null)
    {
        if (_routeServer == null || _session == null || _embyClient == null || _playback.RecoveryRequest is not { } request)
        {
            StatusBlock.Text = AppLanguage.Text("线路信息已更新，请重新选择。", "Routes changed. Select a route again.");
            StatusBlock.Visibility = Visibility.Visible;
            return;
        }
        var oldSession = _session;
        var oldHttp = _httpClient;
        var ticket = SessionRecovery.Shared.Capture(oldSession.LocalAccountId);
        // Before commit the validation code owns 401 handling, including nested path prefixes.
        HttpClient? nextHttp = null;
        var token = _playback.OpenToken;
        StatusBlock.Text = AppLanguage.Text("正在切换线路…", "Switching route…");
        StatusBlock.Visibility = Visibility.Visible;
        try
        {
            if (SessionRecovery.Shared.IsExpired(oldSession.LocalAccountId)) throw new ServerProblem("server-expired");
            EmbyApiClient? client = null;
            IReadOnlyList<EmbyMediaSource> sources = Array.Empty<EmbyMediaSource>();
            using var identity = EmbyClientFactory.CreateValidationClient();
            var plan = await _sessionStore.PrepareRouteAsync(new Wire.ServerChange
            {
                Revision = _routeRevision, Action = "route-select", ConfirmedUrl = confirmedUrl, ServerId = _routeServer.Id, RouteId = routeId
            }, identity, async candidate =>
            {
                if (!oldSession.SharesLoginWith(candidate)) throw new ServerProblem("route-mismatch");
                nextHttp = CreatePlaybackHttpClient(candidate);
                client = EmbyClientFactory.Create(nextHttp, candidate);
                Task<SessionRecovery.Result> VerifyOriginal() => SessionValidation.CheckAsync(ticket, oldSession, _sessionStore);
                await SessionValidation.ValidateRouteAsync(
                    () => client.GetUserViewsAsync(candidate, token, requireItems: true), VerifyOriginal, token);
                await SessionValidation.ValidateRouteAsync(async () =>
                {
                    sources = await client.GetPlaybackInfoAsync(candidate, request.ItemId, cancellation: token);
                }, VerifyOriginal, token, playbackInfo: true);
            }, token);
            token.ThrowIfCancellationRequested();
            if (!plan.ChangesActiveRoute || plan.Session is not { } next || client == null || nextHttp == null)
                throw new ServerProblem("server-changed");

            var original = _playback.PendingRoute is { } pending ? pending.Original : _orchestrator.CurrentDescriptor;
            // The original can fail while the target is being checked.
            // Re-evaluate recovery here, but do not restart a naturally ended item.
            if (_suspended || (!_replacingRoute && !_retryAvailable && _orchestrator.State != PlaybackState.Failed &&
                (original == null || _orchestrator.State == PlaybackState.Stopped)))
            {
                if (await RestoreCommittedRouteAsync(token))
                    UpdateStatus(_retryAvailable && _playback.CanRetry ? PlaybackState.Failed : _orchestrator.State);
                return;
            }
            var sourceId = chosenSource ?? original?.MediaSource.Id ?? request.MediaSourceId;
            if (sources.Count == 0) throw new ServerProblem("route-source");
            sources = PlaybackOrchestrator.SelectableSources(sources);
            if (sources.Count == 0) throw new ServerProblem("route-source-id");
            if ((sourceId.Length > 0 || original != null) && !sources.Any(source => source.Id == sourceId))
            {
                if (!await RestoreCommittedRouteAsync(token)) return;
                StatusBlock.Visibility = Visibility.Collapsed;
                ShowRouteSources(routeId, sources, confirmedUrl);
                return;
            }

            await EnsureNativeSurfaceReadyAsync();
            token.ThrowIfCancellationRequested();
            if (SessionRecovery.Shared.IsExpired(oldSession.LocalAccountId)) throw new ServerProblem("server-expired");
            var previous = _playback.BeginRouteOpen();
            var position = previous.Position;
#if DEBUG
            if (HarnessSession.TestRoute) _harnessRouteResume = position;
#endif
            if (_suspended) _playback.SuspendRoute();
            var paused = previous.Paused;
            original = previous.Original;
            _progressTimer.Stop();
            _openingRoute = (client, next);
            if (original != null && original.MediaSource.Id == sourceId)
                await _orchestrator.ReopenRouteAsync(original, sources, position, paused, token);
            else
            {
                var choice = request.WithSource(sourceId);
                await _orchestrator.StartAsync(choice.ItemId, sources, position, sourceId,
                    choice.AudioStreamIndex, choice.SubtitleStreamIndex, choice.SubtitleLanguage);
            }
            var opened = await _playback.ConfirmRouteOpenAsync(sourceId);
            token.ThrowIfCancellationRequested();
            if (SessionRecovery.Shared.IsExpired(oldSession.LocalAccountId)) throw new ServerProblem("server-expired");
            plan.Commit();
            // The queue can send synchronously. The handler must already
            // recognize B, and ignore 401s on A's last stop, at that point.
            _openingRoute = null;
            _session = next;
            _embyClient = client;
            ChangedRoute = next;
            _httpClient = nextHttp;
            _playback.CommitRouteOpen(opened, (client, next));
            _hasPlaybackContext = true;
            RefreshTimelineDuration();
            _ = DisposeAfterReportsAsync(_reports.Pending, oldHttp);
            LoadRoutes();
            UpdateStatus(_orchestrator.State);
        }
        catch (Exception error)
        {
            if (nextHttp != null && _httpClient == nextHttp) throw;
            _openingRoute = null;
            if (_leaving) return;
            token.ThrowIfCancellationRequested();
            if (!await RestoreCommittedRouteAsync(token)) return;
            if (OfferRenewal(PlaybackTransportFocusTarget.Route))
            {
                StatusBlock.Visibility = Visibility.Collapsed;
                return;
            }
            if (error is ServerProblem { Code: "route-confirm" } &&
                _routeServer.Routes?.FirstOrDefault(r => r.Id == routeId) is { } destination)
            {
                StatusBlock.Visibility = Visibility.Collapsed;
                RouteMenuRows.Children.Clear();
                _routeMenuEntries.Clear();
                RouteMenuTitle.Text = AppLanguage.Text("无法核对服务器标识", "Server ID unavailable");
                RouteMenuStatus.Text = destination.Url;
                RouteMenuStatus.Visibility = Visibility.Visible;
                var cancel = AddRouteOption(new TextBlock { Text = AppLanguage.Text("取消", "Cancel") },
                    () => { CloseRouteMenu(); return Task.CompletedTask; });
                AddRouteOption(new TextBlock { Text = AppLanguage.Text("信任并发送当前登录令牌", "Trust and send sign-in token") },
                    async () =>
                    {
                        CloseRouteMenu();
                        await RunPlaybackCommandAsync(() => SwitchRouteAsync(routeId, chosenSource, destination.Url), route: true);
                    });
                OpenRouteMenu(cancel);
                return;
            }
            if (error is ServerProblem { Code: "server-changed" }) LoadRoutes();
            PlaybackDiagnosticsLog.WriteLine("Playback route switch failed " +
                (error is ServerProblem problem ? problem.Code : error.GetType().Name));
            if (_playback.CanRetry) UpdateStatus(PlaybackState.Failed);
            if (!_overlayVisible) ShowOverlay(false);
            StatusBlock.Text = RouteSwitchFailureText(error);
            StatusBlock.Visibility = Visibility.Visible;
        }
        finally
        {
            _openingRoute = null;
            if (_httpClient != nextHttp) nextHttp?.Dispose();
            if (!_leaving && !token.IsCancellationRequested) RefreshAfterSwitch();
        }
    }

    private async Task SwitchSourceAsync(string sourceId)
    {
        if (_orchestrator.CurrentDescriptor == null || _orchestrator.CurrentMediaSource?.Id == sourceId) return;
        var token = _playback.OpenToken;
        _playback.BeginRouteOpen();
        _progressTimer.Stop();
        try
        {
            await _orchestrator.SwitchMediaSourceAsync(sourceId);
            var opened = await _playback.ConfirmRouteOpenAsync(sourceId);
            token.ThrowIfCancellationRequested();
            _playback.CommitRouteOpen(opened);
            RefreshTimelineDuration();
            UpdateStatus(_orchestrator.State);
        }
        catch (Exception error) when (!token.IsCancellationRequested && _replacingRoute)
        {
            if (!await RestoreCommittedRouteAsync(token)) return;
            PlaybackDiagnosticsLog.WriteLine("Playback source switch failed " + error.GetType().Name);
            UpdateStatus(_orchestrator.State, AppLanguage.Text("切换片源失败，已恢复原片源。",
                "Could not switch versions. The original version was restored."));
            if (!_overlayVisible) ShowOverlay(false);
        }
        finally
        {
            if (!_leaving && !token.IsCancellationRequested) RefreshAfterSwitch();
        }
    }

    private void RefreshAfterSwitch()
    {
        if (!_suspended && _orchestrator.State is PlaybackState.Playing or PlaybackState.Paused)
            _progressTimer.Start();
        UpdateStreamControls();
        UpdateControlStates();
        UpdateProgressSlider();
    }

    private async Task<bool> RestoreCommittedRouteAsync(CancellationToken token)
    {
        if (!_replacingRoute) return true;
        _pendingEncodingReset = null;
        try
        {
            await _playback.RestoreRouteAsync(_suspended);
            token.ThrowIfCancellationRequested();
            _hasPlaybackContext = _orchestrator.CurrentDescriptor != null;
            if (_hasPlaybackContext) RefreshTimelineDuration();
            return true;
        }
        catch (Exception rollbackError) when (!token.IsCancellationRequested)
        {
            if (_leaving) return false;
            PlaybackDiagnosticsLog.WriteLine("Playback route rollback failed " + rollbackError.GetType().Name);
            _hasPlaybackContext = false;
            UpdateStatus(PlaybackState.Failed);
            if (!_overlayVisible) ShowOverlay(false);
            StatusBlock.Text = AppLanguage.Text("切换失败，且原线路未能恢复播放。", "The switch failed and playback could not resume on the original route.");
            return false;
        }
    }

    private static string RouteSwitchFailureText(Exception error)
    {
        if (error is ParentalControlException or ServerProblem { Code: "parental-control" })
            return AppLanguage.Text("家长控制限制了访问。", "Access restricted by parental controls.");
        if (error is ServerProblem { Code: "session-unavailable" })
            return AppLanguage.Text("暂时无法验证当前线路，请重试。", "Cannot verify the current route. Try again.");
        if (error is ServerProblem { Code: "server-expired" })
            return AppLanguage.Text("登录已失效。", "Sign-in expired.");
        if (error is ServerProblem { Code: "route-account-denied" or "access-denied" })
            return AppLanguage.Text("线路拒绝访问。", "Access denied.");
        if (error is HttpRequestException { HttpRequestError: HttpRequestError.SecureConnectionError })
            return AppLanguage.Text("无法与目标线路建立安全连接。", "Could not establish a secure connection to this route.");
        if (error is OperationCanceledException)
            return AppLanguage.Text("请求目标线路超时。", "The target route timed out.");
        if (error is HttpRequestException { StatusCode: System.Net.HttpStatusCode.Unauthorized or System.Net.HttpStatusCode.Forbidden })
            return AppLanguage.Text("目标线路拒绝了当前账户。", "This route rejected the current account.");
        return (error as ServerProblem)?.Code switch
        {
            "session-tls" => AppLanguage.Text("无法与当前线路建立安全连接。", "Could not establish a secure connection to the current route."),
            "session-timeout" => AppLanguage.Text("验证当前线路超时。", "Current route verification timed out."),
            "route-account-timeout" => AppLanguage.Text("验证目标线路账号超时。", "Target account verification timed out."),
            "route-playback-timeout" => AppLanguage.Text("获取目标线路片源超时。", "Loading versions on this route timed out."),
            "route-account" => AppLanguage.Text("无法通过目标线路访问媒体库。", "The library is unavailable on this route."),
            "route-playback-info" => AppLanguage.Text("无法获取目标线路的片源信息。", "Could not load versions on this route."),
            "route-source-id" => AppLanguage.Text("目标线路没有可唯一识别的片源。", "No version on this route has a unique ID."),
            "route-source" => AppLanguage.Text("目标线路没有可用片源。", "No versions are available on that route."),
            "route-mismatch" => AppLanguage.Text("无法确认目标线路属于当前服务器。", "The target route could not be matched to the current server."),
            "route-tls" => AppLanguage.Text("无法与目标线路建立安全连接。", "Could not establish a secure connection to this route."),
            "route-identity" => AppLanguage.Text("无法读取目标线路的服务器信息。", "Could not read server information on the target route."),
            "route-identity-timeout" => AppLanguage.Text("验证目标线路超时。", "Target route verification timed out."),
            "route-redirect" => AppLanguage.Text("目标线路发生重定向，请在首页编辑地址。", "This route redirects. Edit its address from Home."),
            "server-changed" => AppLanguage.Text("线路列表已更新，请重新选择。", "Routes changed. Select a route again."),
            _ => AppLanguage.Text("切换失败，仍选择原线路。", "The switch failed. The original route is still selected.")
        };
    }

    private static async Task DisposeAfterReportsAsync(Task pending, HttpClient? client)
    {
        try { await pending; }
        finally { client?.Dispose(); }
    }
}
