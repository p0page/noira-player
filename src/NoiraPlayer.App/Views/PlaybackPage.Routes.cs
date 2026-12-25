using System;
using System.Collections.Generic;
using System.Linq;
using System.Net.Http;
using System.Threading;
using System.Threading.Tasks;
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

namespace NoiraPlayer.App.Views;

public sealed partial class PlaybackPage
{
    private readonly CancellationTokenSource _routeLifetime = new();
    private Wire.SavedServer? _routeServer;
    private string _routeRevision = "";
    private readonly List<(Button Button, Wire.ServerRoute Route)> _routeMenuEntries = new();
    private bool _routeMenuOpen => RouteMenuLayer.Visibility == Visibility.Visible;
    internal EmbySession? ChangedRoute { get; private set; }

    private static string RouteName(Wire.ServerRoute route) =>
        route.Alias.Length > 0 ? route.Alias : new Uri(route.Url).Authority;

    private void LoadRoutes()
    {
#if DEBUG
        if (HarnessSession.Active) return;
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

    private void Route_OnClick(object sender, RoutedEventArgs args) => ShowRoutes();

    private void ShowRoutes()
    {
        if (_routeMenuOpen || _leaving || !RouteButton.IsEnabled ||
            _routeServer?.Routes is not { Count: > 1 } routes) return;
        var resources = Application.Current.Resources;
        RouteMenuRows.Children.Clear();
        _routeMenuEntries.Clear();
        RouteMenuStatus.Visibility = Visibility.Collapsed;
        Button? selected = null;
        foreach (var route in routes)
        {
            var current = route.Url == _routeServer.ServerUrl;
            var layer = new Image { Style = (Style)resources["OrbitFieldLayer"] };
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
            var button = new Button
            {
                Style = (Style)resources["TvPlaybackMoreMenuButtonStyle"], Content = content
            };
            if (current)
            {
                selected = button;
                var mark = new SymbolIcon(Symbol.Accept);
                Grid.SetColumn(mark, 1);
                content.Children.Add(mark);
            }
            Windows.UI.Xaml.Automation.AutomationProperties.SetName(button, RouteName(route) +
                (current ? AppLanguage.Text("，当前线路", ", current route") : "") + " " + route.Url);
            button.GotFocus += (_, _) => SetMoreDrawerControlVisual(button, layer, true);
            button.LostFocus += (_, _) => SetMoreDrawerControlVisual(button, layer, false);
            button.Click += async (_, _) => await ChooseRouteAsync(route);
            var row = new Grid();
            row.Children.Add(layer);
            row.Children.Add(button);
            RouteMenuRows.Children.Add(row);
            _routeMenuEntries.Add((button, route));
        }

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
        if (!_leaving && _overlayVisible) FocusTransportTarget(PlaybackTransportFocusTarget.Route);
        _overlayIdle.Restart();
    }

    private async Task ChooseRouteAsync(Wire.ServerRoute route)
    {
        if (_leaving || !_routeMenuOpen) return;
        if (route.Url != _routeServer?.ServerUrl && _playback.Busy)
        {
            RouteMenuStatus.Text = AppLanguage.Text("正在处理播放操作，请稍后再切换。", "Wait for the current playback operation to finish.");
            RouteMenuStatus.Visibility = Visibility.Visible;
            return;
        }

        CloseRouteMenu();
        if (route.Url != _routeServer?.ServerUrl)
            await RunPlaybackCommandAsync(() => SwitchRouteAsync(route.Id));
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
                await ChooseRouteAsync(_routeMenuEntries[index].Route);
        }
        else
        {
            var up = key is VirtualKey.Up or VirtualKey.GamepadDPadUp or VirtualKey.GamepadLeftThumbstickUp;
            var next = Math.Clamp(index + (up ? -1 : 1), 0, _routeMenuEntries.Count - 1);
            TryFocusMoreDrawerControl(_routeMenuEntries[next].Button);
        }
    }

    private async Task SwitchRouteAsync(string routeId)
    {
        if (_routeServer == null || _session == null || _embyClient == null || !CanRecoverItem) return;
        var oldSession = _session;
        var oldClient = _embyClient;
        var oldHttp = _httpClient;
        var nextHttp = EmbyClientFactory.CreateValidationClient();
        var token = _routeLifetime.Token;
        PlaybackDescriptor? original = null;
        bool replacing = false, paused = false;
        long position = 0;
        StatusBlock.Text = AppLanguage.Text("正在切换线路…", "Switching route…");
        StatusBlock.Visibility = Visibility.Visible;
        try
        {
            var request = CreateRecoveryRequest();
            EmbyApiClient? client = null;
            IReadOnlyList<EmbyMediaSource> sources = Array.Empty<EmbyMediaSource>();
            using var identity = EmbyClientFactory.CreateValidationClient();
            var plan = await _sessionStore.PrepareRouteAsync(new Wire.ServerChange
            {
                Revision = _routeRevision, Action = "route-select", ServerId = _routeServer.Id, RouteId = routeId
            }, identity, async candidate =>
            {
                if (!oldSession.SharesLoginWith(candidate)) throw new ServerProblem("route-mismatch");
                client = EmbyClientFactory.Create(nextHttp, candidate);
                // Source URLs and signed subtitle links belong to the selected endpoint.
                sources = await client.GetPlaybackInfoAsync(candidate, request.ItemId, cancellation: token);
            }, token);
            token.ThrowIfCancellationRequested();
            if (!plan.ChangesActiveRoute || plan.Session is not { } next || client == null)
                throw new ServerProblem("server-changed");

            original = _orchestrator.CurrentDescriptor;
            paused = original != null && _orchestrator.State == PlaybackState.Paused;
            var sourceId = original?.MediaSource.Id ?? request.MediaSourceId;
            if (sources.Count == 0 || (sourceId.Length > 0 && !sources.Any(source => source.Id == sourceId)))
                throw new ServerProblem("route-source");

            position = original != null ? GetCurrentPositionTicks() :
                _recoveryPosition ?? (_playbackHadStarted ? GetCurrentPositionTicks() : request.StartPositionTicks);
            var stop = _playback.CreateStoppedSessionRequest();
            _progressTimer.Stop();
            _recoveryPosition = position;
            _session = next;
            _embyClient = client;
            replacing = true;
            if (original != null)
                await _orchestrator.ReopenRouteAsync(original, sources, position, paused, token);
            else
            {
                await _orchestrator.StartAsync(request.ItemId, sources, position, sourceId,
                    request.AudioStreamIndex, request.SubtitleStreamIndex, request.SubtitleLanguage);
                if (_orchestrator.State != PlaybackState.Playing || _orchestrator.CurrentDescriptor == null)
                    throw new ServerProblem("route-open");
            }
            plan.Commit();
            replacing = false;
            ChangedRoute = next;
            _httpClient = nextHttp;
            var changedSession = original == null ||
                original.MediaSource.PlaySessionId != _orchestrator.CurrentMediaSource?.PlaySessionId;
            if (changedSession)
            {
                _playback.QueuePlaybackStop(stop);
                _playback.BeginOpen();
            }
            _playback.Bind(client, next);
            _playback.Observe(_orchestrator.CurrentDescriptor!.StartPositionTicks, confirmed: true);
            RememberOpenedPlayback();
            _hasPlaybackContext = true;
            RefreshTimelineDuration();
            if (changedSession) _playback.QueuePlaybackStart();
            else _playback.ReportProgress(PlaybackProgressEvent.QualityChange);
            _ = DisposeAfterReportsAsync(_reports.Pending, oldHttp);
            LoadRoutes();
            UpdateStatus(_orchestrator.State);
        }
        catch (Exception error)
        {
            if (_httpClient == nextHttp) throw;
            if (replacing)
            {
                _session = oldSession;
                _embyClient = oldClient;
            }
            if (_leaving) return;
            if (error is ServerProblem { Code: "server-changed" }) LoadRoutes();
            PlaybackDiagnosticsLog.WriteLine("Playback route switch failed " +
                (error is ServerProblem problem ? problem.Code : error.GetType().Name));
            if (replacing && original != null)
            {
                try
                {
                    await _orchestrator.ReopenRouteAsync(original, original.AvailableSources, position, paused, token);
                    RememberOpenedPlayback();
                    _hasPlaybackContext = true;
                    RefreshTimelineDuration();
                }
                catch (Exception rollbackError)
                {
                    if (_leaving) return;
                    PlaybackDiagnosticsLog.WriteLine("Playback route rollback failed " + rollbackError.GetType().Name);
                    UpdateStatus(PlaybackState.Failed);
                    StatusBlock.Text = AppLanguage.Text("切换失败，且原线路未能恢复播放。", "The switch failed and playback could not resume on the original route.");
                    return;
                }
            }
            else if (replacing && _orchestrator.CurrentDescriptor != null)
            {
                // A failed commit after a recovery open must not leave the new route playing.
                await _orchestrator.StopAsync();
            }
            if (_leaving) return;
            if (_orchestrator.State == PlaybackState.Failed || (replacing && original == null))
                UpdateStatus(PlaybackState.Failed);
            StatusBlock.Text = RouteSwitchFailureText(error);
            StatusBlock.Visibility = Visibility.Visible;
        }
        finally
        {
            if (_httpClient != nextHttp) nextHttp.Dispose();
            if (!_leaving)
            {
                if (!_suspended && _orchestrator.State is PlaybackState.Playing or PlaybackState.Paused)
                    _progressTimer.Start();
                UpdateStreamControls();
                UpdateControlStates();
                UpdateProgressSlider();
            }
        }
    }

    private static string RouteSwitchFailureText(Exception error)
    {
        if (error is OperationCanceledException)
            return AppLanguage.Text("请求目标线路超时。", "The target route timed out.");
        if (error is HttpRequestException { StatusCode: System.Net.HttpStatusCode.Unauthorized or System.Net.HttpStatusCode.Forbidden })
            return AppLanguage.Text("目标线路拒绝了当前账户。", "This route rejected the current account.");
        return (error as ServerProblem)?.Code switch
        {
            "route-source" => AppLanguage.Text("目标线路没有当前片源，请先换片源再切线。", "The selected version is unavailable on that route. Change the source before switching."),
            "route-mismatch" => AppLanguage.Text("无法确认目标线路属于当前服务器。", "The target route could not be matched to the current server."),
            "route-current-identity" => AppLanguage.Text("无法验证原线路的服务器身份。", "Could not verify the identity of the original server."),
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
