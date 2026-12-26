using System;
using System.IO;
using System.Linq;
using Xunit;

namespace NoiraPlayer.Core.Tests.Design;

public sealed class ModernUwpToolchainScriptTests
{
    [Fact]
    public void Modern_Build_Script_Fails_Fast_When_DotNet_Sdk_10_Is_Missing()
    {
        var script = ReadToolScript("Build-NoiraModernUwp.ps1");

        Assert.Contains("NoiraModernToolchain.ps1", script, StringComparison.Ordinal);
        Assert.Contains(". $modernToolchainScriptPath", script, StringComparison.Ordinal);
        Assert.Contains("Assert-DotNetSdkSupportsModernNet", script, StringComparison.Ordinal);
        Assert.True(
            script.IndexOf("Assert-DotNetSdkSupportsModernNet", StringComparison.Ordinal) <
            script.IndexOf("Resolve-ModernMsBuildPath $MsBuildPath", StringComparison.Ordinal),
            "Modern SDK preflight should run before resolving MSBuild/building the project.");
    }

    [Fact]
    public void Modern_Build_Script_Fails_Publish_When_Aot_Or_Trim_Warnings_Appear()
    {
        var script = ReadToolScript("Build-NoiraModernUwp.ps1");

        Assert.Contains("Assert-NoAotOrTrimWarnings", script, StringComparison.Ordinal);
        Assert.Contains("Invoke-CapturedProcess", script, StringComparison.Ordinal);
        Assert.Contains("'IL2\\d{3}|IL3\\d{3}'", script, StringComparison.Ordinal);
        Assert.Contains("$Target -eq 'Publish' -and -not $DisableAot", script, StringComparison.Ordinal);
        Assert.Contains("Native AOT/trimming warnings are blockers", script, StringComparison.Ordinal);
    }

    [Fact]
    public void Modern_Validation_And_Store_Candidates_Only_Stage_In_Fresh_Layouts()
    {
        var script = ReadToolScript("Register-NoiraModernUwp.ps1");

        Assert.Contains("$useDefaultLayout = !$PSBoundParameters.ContainsKey('LayoutDirectory')", script, StringComparison.Ordinal);
        Assert.Contains("$Candidate -and ($Configuration -ne 'Release' -or !$ValidateOnly -or $useDefaultLayout)", script, StringComparison.Ordinal);
        Assert.Contains("$prefix = if ($ValidateOnly) { 'Validate' }", script, StringComparison.Ordinal);
        Assert.Contains("Join-Path $layoutRoot \"$prefix-$([guid]::NewGuid().ToString('N'))\"", script, StringComparison.Ordinal);
        Assert.Contains("if (Test-Path -LiteralPath $LayoutDirectory)", script, StringComparison.Ordinal);
        Assert.Contains("throw \"Layout directory already exists:", script, StringComparison.Ordinal);
        Assert.Contains("New-Item -ItemType Directory -Path $LayoutDirectory | Out-Null", script, StringComparison.Ordinal);
        Assert.DoesNotContain("Remove-DirectoryInsideRoot", script, StringComparison.Ordinal);
        Assert.DoesNotContain("Remove-Item -LiteralPath $LayoutDirectory", script, StringComparison.Ordinal);
    }

    [Fact]
    public void Modern_Registration_Guards_The_Default_Layout_And_Package_Changes()
    {
        var script = ReadToolScript("Register-NoiraModernUwp.ps1");

        Assert.Contains("Get-Process -Name 'NoiraPlayer.App'", script, StringComparison.Ordinal);
        Assert.DoesNotContain("Stop-Process", script, StringComparison.Ordinal);
        Assert.DoesNotContain("Remove-AppxPackage", script, StringComparison.OrdinalIgnoreCase);
        Assert.Contains(@"bin\$flavor\AppxLayouts\$Configuration\$Platform", script, StringComparison.Ordinal);
        Assert.Contains("[IO.FileAttributes]::ReparsePoint", script, StringComparison.Ordinal);
        Assert.Contains("$previous.Package.Identity.Name -cne 'NoiraPlayer.App'", script, StringComparison.Ordinal);
        Assert.Single(script.Split('\n'), line => line.TrimStart().StartsWith("Remove-Item ", StringComparison.Ordinal));

        var offset = 0;
        foreach (var step in new[]
        {
            "if (!$ValidateOnly) { Assert-NoiraStopped }",
            "Required staged package file not found",
            "$report.registrationAction = 'validated'",
            "return",
            "if ($useDefaultLayout)",
            "$registeredLayout = Join-Path $layoutRoot 'NativeAot'",
            "Assert-NoiraLayout $registeredLayout",
            "Assert-NoiraStopped",
            "[IO.Directory]::Move($registeredLayout, $backup)",
            "[IO.Directory]::Move($staged, $registeredLayout)",
            "Assert-NoiraStopped",
            "Add-AppxPackage -Register",
            "[IO.Directory]::Move($backup, $registeredLayout)",
            "([version]$_.Version) -eq $packageVersion",
            @"$_.InstallLocation.TrimEnd('\') -ieq $report.layoutDirectory.TrimEnd('\')",
            "Assert-NoiraLayout $backup",
            "Remove-Item -LiteralPath $backup -Recurse -Force",
            "$report.registered = $true",
        })
        {
            var index = script.IndexOf(step, offset, StringComparison.Ordinal);
            Assert.True(index >= 0, $"Registration step missing or out of order: {step}");
            offset = index + step.Length;
        }
    }

    [Fact]
    public void Home_Page_Writes_Privacy_Safe_Semantic_Diagnostics()
    {
        var homePage = ReadAppSource("Views", "HomePage.xaml.cs");

        Assert.Contains("HomePageEvidenceFileName = \"home-page-evidence.json\"", homePage, StringComparison.Ordinal);
        Assert.Contains("WriteHomePageEvidenceAsync", homePage, StringComparison.Ordinal);
        Assert.Contains("Windows.Data.Json.JsonObject", homePage, StringComparison.Ordinal);
        Assert.Contains("renderStage", homePage, StringComparison.Ordinal);
        Assert.Contains("supplemental", homePage, StringComparison.Ordinal);
        Assert.Contains("libraryCount", homePage, StringComparison.Ordinal);
        Assert.Contains("libraryPreviewCount", homePage, StringComparison.Ordinal);
        Assert.Contains("libraryPreviewMissingCount", homePage, StringComparison.Ordinal);
        Assert.Contains("rowCount", homePage, StringComparison.Ordinal);
        Assert.Contains("homeSectionCount", homePage, StringComparison.Ordinal);
        Assert.Contains("previewEvidenceStatus", homePage, StringComparison.Ordinal);
        Assert.Contains("InteractiveRequestMaxAttempts", homePage, StringComparison.Ordinal);
        Assert.Contains("RequiredInteractiveRequestMaxAttempts", homePage, StringComparison.Ordinal);
        Assert.Contains("TryLoadRequiredListAsync(() => client.GetUserViewsAsync(session))", homePage, StringComparison.Ordinal);
        Assert.Contains("TryGetRequiredListOrEmptyAsync", homePage, StringComparison.Ordinal);
        Assert.Contains("interactiveRequestMaxAttempts", homePage, StringComparison.Ordinal);
        Assert.Contains("requiredInteractiveRequestMaxAttempts", homePage, StringComparison.Ordinal);
        Assert.DoesNotContain(
            "view.Name",
            homePage.Substring(homePage.IndexOf("private async Task WriteHomePageEvidenceAsync", StringComparison.Ordinal)),
            StringComparison.Ordinal);
    }

    private static string ReadToolScript(string fileName)
    {
        return File.ReadAllText(Path.Combine(FindRepositoryRoot(), "tools", fileName));
    }

    private static string ReadAppSource(params string[] pathParts)
    {
        return File.ReadAllText(Path.Combine(new[] { FindRepositoryRoot(), "src", "NoiraPlayer.App" }.Concat(pathParts).ToArray()));
    }

    private static string FindRepositoryRoot()
    {
        var directory = new DirectoryInfo(AppContext.BaseDirectory);
        while (directory != null)
        {
            if (File.Exists(Path.Combine(directory.FullName, "tools", "Build-NoiraModernUwp.ps1")))
            {
                return directory.FullName;
            }

            directory = directory.Parent;
        }

        throw new InvalidOperationException("Repository root not found.");
    }
}
