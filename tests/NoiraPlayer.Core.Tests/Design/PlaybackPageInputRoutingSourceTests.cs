using System;
using System.IO;
using System.Linq;
using System.Xml.Linq;
using Xunit;

namespace NoiraPlayer.Core.Tests.Design;

public sealed class PlaybackPageInputRoutingSourceTests
{
    [Theory]
    [InlineData("PlaybackTransportStrip")]
    [InlineData("MoreDrawer")]
    public void Playback_Controls_Stay_At_The_Bottom_Regardless_Of_Subtitle_Selection(string name)
    {
        var page = Path.Combine(FindRepositoryRoot(), "src", "NoiraPlayer.App", "Views", "PlaybackPage.xaml");
        var xaml = XDocument.Load(page);
        XNamespace x = "http://schemas.microsoft.com/winfx/2006/xaml";
        var panel = xaml.Descendants().Single(node => (string?)node.Attribute(x + "Name") == name);
        Assert.Equal("Bottom", (string?)panel.Attribute("VerticalAlignment"));
        Assert.DoesNotContain(name + ".VerticalAlignment =", File.ReadAllText(page + ".cs"), StringComparison.Ordinal);
    }

    [Fact]
    public void Playback_Page_Separates_Desktop_Keyboard_From_App_Level_Gamepad_Input()
    {
        var root = FindRepositoryRoot();
        var pageSource = File.ReadAllText(Path.Combine(root, "src", "NoiraPlayer.App", "Views", "PlaybackPage.xaml.cs"));
        var pageXaml = File.ReadAllText(Path.Combine(root, "src", "NoiraPlayer.App", "Views", "PlaybackPage.xaml"));

        Assert.Contains("CoreWindow.KeyDown += PlaybackPage_OnCoreWindowKeyDown", pageSource, StringComparison.Ordinal);
        Assert.Contains("CoreWindow.KeyDown -= PlaybackPage_OnCoreWindowKeyDown", pageSource, StringComparison.Ordinal);
        Assert.Contains("InputContext.NativePlayback", pageSource, StringComparison.Ordinal);
        Assert.Contains("PlaybackPage_OnGamepadInput", pageSource, StringComparison.Ordinal);
        Assert.Contains("IsGamepadVirtualKey(args.VirtualKey)", pageSource, StringComparison.Ordinal);
        Assert.DoesNotContain("Gamepad.Gamepads", pageSource, StringComparison.Ordinal);
        Assert.DoesNotContain("AddHandler(KeyDownEvent", pageSource, StringComparison.Ordinal);
        Assert.DoesNotContain("KeyDown=\"Page_OnKeyDown\"", pageXaml, StringComparison.Ordinal);

        var unloadStart = pageSource.IndexOf("private async void PlaybackPage_OnUnloaded", StringComparison.Ordinal);
        var unloadEnd = pageSource.IndexOf("private async void SourceBox_OnSelectionChanged", unloadStart, StringComparison.Ordinal);
        Assert.True(unloadStart >= 0);
        Assert.True(unloadEnd > unloadStart);
        var unloadSource = pageSource.Substring(unloadStart, unloadEnd - unloadStart);
        Assert.Contains("DetachPlaybackInput();", unloadSource, StringComparison.Ordinal);
        Assert.True(
            unloadSource.IndexOf("DetachPlaybackInput();", StringComparison.Ordinal) <
            unloadSource.IndexOf("await ", StringComparison.Ordinal));
        Assert.Contains("if (_inputRegistration != null)", pageSource, StringComparison.Ordinal);
    }

    [Fact]
    public void Hybrid_Shell_Debug_Command_Bypasses_Web_Ui_For_All_Quality_Run_Sources()
    {
        var root = FindRepositoryRoot();
        var mainPageSource = File.ReadAllText(Path.Combine(root, "src", "NoiraPlayer.App", "MainPage.xaml.cs"));
        var launchRequestSource = File.ReadAllText(Path.Combine(
            root,
            "src",
            "NoiraPlayer.App",
            "Navigation",
            "DebugQualityLaunchRequest.cs"));

        Assert.Contains("TryRunDevelopmentPlaybackCommandAsync", mainPageSource, StringComparison.Ordinal);
        Assert.Contains("command.Route != \"quality-run\"", mainPageSource, StringComparison.Ordinal);
        Assert.DoesNotContain(
            "command.Route != \"quality-run\" ||\r\n                    string.IsNullOrWhiteSpace(command.StreamUrl)",
            mainPageSource,
            StringComparison.Ordinal);
        Assert.Contains("await file.DeleteAsync(StorageDeleteOption.PermanentDelete);", mainPageSource, StringComparison.Ordinal);
        Assert.Contains("new DebugQualityLaunchRequest", mainPageSource, StringComparison.Ordinal);
        Assert.Contains("DebugQualityLaunchRequest(DevelopmentNavigationCommand", launchRequestSource, StringComparison.Ordinal);
        Assert.DoesNotContain("typeof(HomePage)", mainPageSource, StringComparison.Ordinal);
        Assert.DoesNotContain("typeof(LoginPage)", mainPageSource, StringComparison.Ordinal);
    }

    [Fact]
    public void Source_Switch_Fixture_Closes_Only_Visible_Layers_Before_Sampling()
    {
        var views = Path.Combine(FindRepositoryRoot(), "src", "NoiraPlayer.App", "Views");
        var source = File.ReadAllText(Path.Combine(views, "PlaybackPage.xaml.cs"));
        var start = source.IndexOf("private async Task VerifySourceSwitchAsync()", StringComparison.Ordinal);
        var end = source.IndexOf("private async Task ObserveSeekComparisonAsync()", start, StringComparison.Ordinal);
        var change = source[start..end];
        var next = 0;
        foreach (var step in new[]
        {
            "await SelectHarnessOptionAsync(PlaybackTransportFocusTarget.Source, 0, 1)",
            "if (_moreVisible && (!await HandlePlaybackKeyAsync(VirtualKey.GamepadB, false, InputPhase.Pressed) || _moreVisible))",
            "if (_overlayVisible && (!await HandlePlaybackKeyAsync(VirtualKey.GamepadB, false, InputPhase.Pressed) || _overlayVisible))",
            "source-unobscured",
            "source-clock",
        })
        {
            var position = change.IndexOf(step, next, StringComparison.Ordinal);
            Assert.True(position >= next, $"Missing or out-of-order source switch step: {step}");
            next = position + step.Length;
        }
        Assert.Equal(2, change.Split("VirtualKey.GamepadB").Length - 1);
        Assert.DoesNotContain("Frame.GoBack", change, StringComparison.Ordinal);
    }

    private static string FindRepositoryRoot()
    {
        var directory = new DirectoryInfo(AppContext.BaseDirectory);
        while (directory != null)
        {
            if (File.Exists(Path.Combine(directory.FullName, "src", "NoiraPlayer.App", "Views", "PlaybackPage.xaml.cs")))
            {
                return directory.FullName;
            }

            directory = directory.Parent;
        }

        throw new DirectoryNotFoundException("Repository root was not found.");
    }
}
