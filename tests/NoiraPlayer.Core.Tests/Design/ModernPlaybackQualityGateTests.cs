using System;
using System.IO;
using Xunit;

namespace NoiraPlayer.Core.Tests.Design;

public sealed class ModernPlaybackQualityGateTests
{
    [Theory]
    [InlineData("Write-AppQualityRunCommand.ps1")]
    [InlineData("Export-AppQualityRunReports.ps1")]
    public void Debug_quality_tools_do_not_own_app_lifecycle_or_desktop_capture(string scriptName)
    {
        var script = ReadToolScript(Path.Combine("quality-run", scriptName));
        foreach (var command in new[] { "Register-Noira", "Add-AppxPackage", "Remove-AppxPackage",
            "Stop-Process", "Start-Process", "CopyFromScreen", "Remove-Item" })
        {
            Assert.DoesNotContain(command, script, StringComparison.OrdinalIgnoreCase);
        }
    }

    [Theory]
    [InlineData("run.mjs")]
    [InlineData("suites.mjs")]
    [InlineData("release-driver.mjs")]
    [InlineData("ReleaseUI.ps1")]
    public void Release_regression_does_not_seed_Debug_navigation(string fileName)
    {
        var script = ReadToolScript(Path.Combine("harness", fileName));
        Assert.DoesNotContain("Write-AppQualityRunCommand", script, StringComparison.OrdinalIgnoreCase);
        Assert.DoesNotContain("Write-AppUiSampleCommand", script, StringComparison.OrdinalIgnoreCase);
        Assert.DoesNotContain("dev-command.json", script, StringComparison.OrdinalIgnoreCase);
    }

    private static string ReadToolScript(string fileName)
    {
        return File.ReadAllText(Path.Combine(FindRepositoryRoot(), "tools", fileName));
    }

    private static string FindRepositoryRoot()
    {
        var directory = new DirectoryInfo(AppContext.BaseDirectory);
        while (directory != null)
        {
            if (File.Exists(Path.Combine(directory.FullName, "NoiraPlayer.sln")))
            {
                return directory.FullName;
            }

            directory = directory.Parent;
        }

        throw new InvalidOperationException("Repository root not found.");
    }
}
