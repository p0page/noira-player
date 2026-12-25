using System;
using System.Linq;
using System.Net.Http;
using System.Threading;
using System.Threading.Tasks;
using NoiraPlayer.App.Services;
using NoiraPlayer.Core.Contracts;
using NoiraPlayer.Core.Emby;
using NoiraPlayer.Core.Playback;
using Windows.UI.Xaml;
using Windows.UI.Xaml.Controls;
using Windows.UI.Xaml.Controls.Primitives;
using Windows.UI.Xaml.Media;

namespace NoiraPlayer.App.Views;

public sealed partial class PlaybackPage
{
    private readonly CancellationTokenSource _routeLifetime = new();
    private Wire.SavedServer? _routeServer;
    private string _routeRevision = "";
    private bool _routeMenuOpen;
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
        var current = _routeServer?.Routes?.FirstOrDefault(r => r.Url == _session.ServerUrl);
        if (current != null) RouteLabel.Text = RouteName(current);
    }

    private void Route_OnClick(object sender, RoutedEventArgs args) => ShowRoutes();

    private void ShowRoutes()
    {
        if (_routeMenuOpen || !RouteButton.IsEnabled || _playback.Busy ||
            _routeServer?.Routes is not { Count: > 1 } routes) return;
        var resources = Application.Current.Resources;
        var rows = new StackPanel { Spacing = 8, Padding = new Thickness(18) };
        rows.Children.Add(new TextBlock
        {
            Text = AppLanguage.Text("切换线路", "Switch route"), FontSize = 22,
            Foreground = (Brush)resources["PlaybackFocusBrush"], Margin = new Thickness(6, 0, 0, 8)
        });
        var menu = new Flyout
        {
            Placement = FlyoutPlacementMode.Top,
            FlyoutPresenterStyle = (Style)resources["PlaybackRouteFlyout"],
            Content = new ScrollViewer
            {
                Content = rows, Width = Math.Min(416, ActualWidth * .86),
                MaxHeight = Math.Min(460, ActualHeight * .55),
                HorizontalScrollMode = ScrollMode.Disabled, VerticalScrollBarVisibility = ScrollBarVisibility.Auto
            }
        };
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
            var button = new Button { Style = (Style)resources["TvPlaybackMoreMenuButtonStyle"], Content = content };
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
            button.Click += async (_, _) =>
            {
                menu.Hide();
                if (!current && !_leaving)
                    await RunPlaybackCommandAsync(() => SwitchRouteAsync(route.Id));
            };
            var row = new Grid();
            row.Children.Add(layer);
            row.Children.Add(button);
            rows.Children.Add(row);
        }
        menu.Opened += (_, _) => selected?.Focus(FocusState.Keyboard);
        menu.Closed += (_, _) =>
        {
            _routeMenuOpen = false;
            if (!_leaving && _overlayVisible) FocusTransportTarget(PlaybackTransportFocusTarget.Route);
            _overlayIdle.Restart();
        };
        _routeMenuOpen = true;
        menu.ShowAt(RouteButton);
    }

    private async Task SwitchRouteAsync(string routeId)
    {
        if (_routeServer == null || _session == null || _embyClient == null ||
            _orchestrator.CurrentDescriptor is not { } previous) return;
        var oldSession = _session;
        var oldClient = _embyClient;
        var oldHttp = _httpClient;
        var nextHttp = EmbyClientFactory.CreateValidationClient();
        var token = _routeLifetime.Token;
        bool replacing = false, paused = false;
        long position = 0;
        StatusBlock.Text = AppLanguage.Text("正在切换线路…", "Switching route…");
        StatusBlock.Visibility = Visibility.Visible;
        try
        {
            using var identity = EmbyClientFactory.CreateValidationClient();
            var plan = await _sessionStore.PrepareRouteAsync(new Wire.ServerChange
            {
                Revision = _routeRevision, Action = "route-select", ServerId = _routeServer.Id, RouteId = routeId
            }, identity, token);
            if (!plan.Active || plan.Session == null || !oldSession.SharesLoginWith(plan.Session))
                throw new InvalidOperationException();
            var next = plan.Session;
            var client = EmbyClientFactory.Create(nextHttp, next);
            // Never reuse source URLs or signed subtitle links from the previous endpoint.
            var sources = await client.GetPlaybackInfoAsync(next, previous.ItemId);
            if (_leaving || _orchestrator.CurrentDescriptor != previous ||
                _orchestrator.State is not (PlaybackState.Playing or PlaybackState.Paused) ||
                !sources.Any(s => s.Id == previous.MediaSource.Id)) throw new InvalidOperationException();
            paused = _orchestrator.State == PlaybackState.Paused;
            position = GetCurrentPositionTicks();
            var stop = _playback.CreateStoppedSessionRequest();
            _progressTimer.Stop();
            _session = next;
            _embyClient = client;
            replacing = true;
            await _orchestrator.ReopenRouteAsync(previous, sources, position, paused, token);
            plan.Commit();
            replacing = false;
            ChangedRoute = next;
            _httpClient = nextHttp;
            var changedSession = previous.MediaSource.PlaySessionId != _orchestrator.CurrentMediaSource?.PlaySessionId;
            if (changedSession)
            {
                _playback.QueuePlaybackStop(stop);
                _playback.BeginOpen();
            }
            _playback.Bind(client, next);
            _playback.Observe(position, confirmed: true);
            if (changedSession) _playback.QueuePlaybackStart();
            else _playback.ReportProgress(PlaybackProgressEvent.QualityChange);
            _ = DisposeAfterReportsAsync(_reports.Pending, oldHttp);
            LoadRoutes();
            UpdateStatus(_orchestrator.State);
        }
        catch (Exception)
        {
            if (_leaving) return;
            if (_httpClient == nextHttp) throw;
            if (replacing)
            {
                _session = oldSession;
                _embyClient = oldClient;
                await _orchestrator.ReopenRouteAsync(previous, previous.AvailableSources, position, paused, token);
            }
            StatusBlock.Text = AppLanguage.Text("切换失败，已保留原线路。", "Could not switch. Original route kept.");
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

    private static async Task DisposeAfterReportsAsync(Task pending, HttpClient? client)
    {
        try { await pending; }
        finally { client?.Dispose(); }
    }
}
