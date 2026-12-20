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
        Assert.Contains("[ValidateSet('Build', 'Publish', 'Verify', 'Check', 'PlaybackCheck', 'CutoverCheck')]", script, StringComparison.Ordinal);
        Assert.Contains("NoiraPlayer.sln", script, StringComparison.Ordinal);
        Assert.DoesNotContain("NoiraPlayer.Legacy.sln", script, StringComparison.Ordinal);
        Assert.DoesNotContain("NoiraPlayer.Modern.sln", script, StringComparison.Ordinal);
        Assert.Contains("Build-NoiraModernUwp.ps1", script, StringComparison.Ordinal);
        Assert.Contains("Test-NoiraModernUwp.ps1", script, StringComparison.Ordinal);
        Assert.Contains("Test-NoiraModernPlaybackQuality.ps1", script, StringComparison.Ordinal);
        Assert.Contains("Invoke-CoreTests", script, StringComparison.Ordinal);
        Assert.Contains("NoiraPlayer.Core.Tests.csproj", script, StringComparison.Ordinal);
        Assert.Contains("'dotnet' @(", script, StringComparison.Ordinal);
        Assert.Contains("'-c'", script, StringComparison.Ordinal);
        Assert.Contains("$Configuration", script, StringComparison.Ordinal);
        Assert.Contains("Resolve-ModernMsBuildPath", script, StringComparison.Ordinal);
        Assert.DoesNotContain("Resolve-LegacyMsBuildPath", script, StringComparison.Ordinal);
        Assert.Contains("NoiraModernToolchain.ps1", script, StringComparison.Ordinal);
        Assert.Contains(". $modernToolchainScriptPath", script, StringComparison.Ordinal);
        Assert.Contains("Assert-DotNetSdkSupportsModernNet", script, StringComparison.Ordinal);
        Assert.Contains("[int]$PostLaunchDelaySeconds = 45", script, StringComparison.Ordinal);
        Assert.Contains("[switch]$RequirePlaybackQualityPass", script, StringComparison.Ordinal);
        Assert.Contains("'-PostLaunchDelaySeconds'", script, StringComparison.Ordinal);
        Assert.DoesNotContain("Legacy toolchain currently supports only the Build target", script, StringComparison.Ordinal);
        Assert.Contains("Check", script, StringComparison.Ordinal);
        Assert.Contains("PlaybackCheck", script, StringComparison.Ordinal);
        Assert.Contains("CutoverCheck", script, StringComparison.Ordinal);
        Assert.DoesNotContain("MigrationCheck", script, StringComparison.Ordinal);
        Assert.DoesNotContain("Invoke-MigrationCheck", script, StringComparison.Ordinal);
        Assert.Contains("Invoke-CutoverCheck", script, StringComparison.Ordinal);
        Assert.Contains("'modern-cutover-debug-check'", script, StringComparison.Ordinal);
        Assert.Contains("'modern-cutover-release-check'", script, StringComparison.Ordinal);
        Assert.Contains("node $runner --full", script, StringComparison.Ordinal);
        Assert.DoesNotContain("'legacy-debug-build'", script, StringComparison.Ordinal);
        Assert.DoesNotContain("migrationCheckSucceeded = $true", script, StringComparison.Ordinal);
        Assert.Contains("AppxPackageSigningEnabled=false", script, StringComparison.Ordinal);
    }

    [Fact]
    public void Cutover_Check_Summary_Surfaces_Home_And_Playback_Evidence()
    {
        var script = ReadToolScript("Build-Noira.ps1");

        Assert.Contains("Read-MigrationChildReport", script, StringComparison.Ordinal);
        Assert.Contains("New-HomePageGateSummary", script, StringComparison.Ordinal);
        Assert.Contains("homePageEvidence", script, StringComparison.Ordinal);
        Assert.Contains("semanticEvidenceStatus", script, StringComparison.Ordinal);
        Assert.Contains("interactiveRequestMaxAttempts", script, StringComparison.Ordinal);
        Assert.Contains("libraryPreviewMissingCount", script, StringComparison.Ordinal);
        Assert.Contains("previewEvidenceStatus", script, StringComparison.Ordinal);
        Assert.Contains("harness = $result", script, StringComparison.Ordinal);
        Assert.Contains(@"artifacts\harness\$($result.run).json", script, StringComparison.Ordinal);
    }

    [Fact]
    public void Playback_Check_Remains_A_Strict_Standalone_Diagnostic()
    {
        var script = ReadToolScript("Build-Noira.ps1");
        Assert.Contains("[switch]$RequirePlaybackQualityPass", script, StringComparison.Ordinal);
        Assert.Contains("'-RequireQualityPass'", script, StringComparison.Ordinal);
    }

    [Fact]
    public void Cutover_Uses_One_Fail_Closed_Harness_After_Checking_Both_Builds()
    {
        var script = ReadToolScript("Build-Noira.ps1");
        var from = script.IndexOf("function Invoke-CutoverCheck", StringComparison.Ordinal);
        var to = script.IndexOf("function Invoke-SolutionBuild", from, StringComparison.Ordinal);
        var section = script.Substring(from, to - from);
        Assert.DoesNotContain("'-Toolchain'", section, StringComparison.Ordinal);
        Assert.DoesNotContain("'Legacy'", section, StringComparison.Ordinal);
        Assert.DoesNotContain("Invoke-CutoverPlaybackCheck", script, StringComparison.Ordinal);
        Assert.DoesNotContain("'PlaybackCheck'", section, StringComparison.Ordinal);
        Assert.DoesNotContain("CutoverPlaybackQualityMaxAttempts", script, StringComparison.Ordinal);
        Assert.Contains(@"tools\harness\run.mjs", section, StringComparison.Ordinal);
        Assert.Contains("$result.scope -ne 'application'", section, StringComparison.Ordinal);
        Assert.Contains("$exitCode -eq 0 -and $result.acceptance -eq 'pass'", section, StringComparison.Ordinal);
        Assert.Contains("cutoverCheckSucceeded = $ok", section, StringComparison.Ordinal);
        Assert.Contains("if (!$ok) { throw", section, StringComparison.Ordinal);
        var debug = section.IndexOf("$debugOutput =", StringComparison.Ordinal);
        Assert.True(section.IndexOf("$releaseOutput =", StringComparison.Ordinal) < debug);
        Assert.True(debug < section.IndexOf("node $runner --full", StringComparison.Ordinal));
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
