using System;
using System.IO;
using Xunit;

namespace NoiraPlayer.Core.Tests.Design;

public sealed class UnifiedBuildEntryPointTests
{
    [Fact]
    public void Unified_Build_Entry_Point_Is_Modern_Only()
    {
        var script = ReadToolScript("Build-Noira.ps1");

        Assert.DoesNotContain("$Toolchain", script, StringComparison.Ordinal);
        Assert.DoesNotContain("[ValidateSet('Modern', 'Legacy')]", script, StringComparison.Ordinal);
        Assert.Contains("[ValidateSet('Build', 'Publish')]", script, StringComparison.Ordinal);
        Assert.Contains("NoiraPlayer.sln", script, StringComparison.Ordinal);
        Assert.DoesNotContain("NoiraPlayer.Legacy.sln", script, StringComparison.Ordinal);
        Assert.DoesNotContain("NoiraPlayer.Modern.sln", script, StringComparison.Ordinal);
        Assert.Contains("Build-NoiraModernUwp.ps1", script, StringComparison.Ordinal);
        Assert.Contains("& $modernBuildScriptPath -Target Publish", script, StringComparison.Ordinal);
        Assert.Contains("& $msbuild @arguments", script, StringComparison.Ordinal);
        Assert.Contains("$Configuration", script, StringComparison.Ordinal);
        Assert.Contains("Resolve-ModernMsBuildPath", script, StringComparison.Ordinal);
        Assert.DoesNotContain("Resolve-LegacyMsBuildPath", script, StringComparison.Ordinal);
        Assert.Contains("NoiraModernToolchain.ps1", script, StringComparison.Ordinal);
        Assert.Contains(". $modernToolchainScriptPath", script, StringComparison.Ordinal);
        Assert.Contains("Assert-DotNetSdkSupportsModernNet", script, StringComparison.Ordinal);
        Assert.DoesNotContain("Invoke-CoreTests", script, StringComparison.Ordinal);
        Assert.DoesNotContain("Test-Noira", script, StringComparison.Ordinal);
        Assert.DoesNotContain("Register-Noira", script, StringComparison.Ordinal);
        Assert.DoesNotContain("ScreenshotPath", script, StringComparison.Ordinal);
        Assert.Contains("AppxPackageSigningEnabled=false", script, StringComparison.Ordinal);
    }

    [Fact]
    public void Release_acceptance_never_registers_or_replaces_a_daily_app()
    {
        var runner = File.ReadAllText(Path.Combine(FindRepositoryRoot(), "tools", "harness", "run.mjs"));
        Assert.Contains("verifyRelease(", runner, StringComparison.Ordinal);
        Assert.Contains("releasePackage()", runner, StringComparison.Ordinal);
        Assert.DoesNotContain("Register-Noira", runner, StringComparison.Ordinal);
        Assert.DoesNotContain("Noira.Integration", runner, StringComparison.Ordinal);
        Assert.Contains("acceptance:scope==='application'", runner, StringComparison.Ordinal);
    }

    [Theory]
    [InlineData("Test-NoiraModernUwp.ps1")]
    [InlineData("Test-NoiraModernPlaybackQuality.ps1")]
    public void Retired_app_automation_scripts_are_not_distributed(string script)
    {
        Assert.False(File.Exists(Path.Combine(FindRepositoryRoot(), "tools", script)));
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
