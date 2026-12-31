using System;
using System.IO;
using Xunit;

namespace NoiraPlayer.Core.Tests.Design;

public sealed class NativeAotJsonSourceTests
{
    [Fact]
    public void Core_Json_Serialization_Uses_Source_Generated_Metadata()
    {
        var coreSource = ReadSources("NoiraPlayer.Core");
        var qualitySource = ReadSources("NoiraPlayer.Quality");
        var embyApiClientSource = ReadSource("NoiraPlayer.Core", "Emby", "EmbyApiClient.cs");
        var playbackQualitySerializerSource = ReadSource("NoiraPlayer.Quality", "PlaybackQuality", "PlaybackQualityReportSerializer.cs");

        foreach (var source in new[] { coreSource, qualitySource })
        {
            Assert.DoesNotContain("JsonSerializer.Deserialize<", source);
            Assert.DoesNotContain("JsonSerializer.Serialize(new {", source);
            Assert.DoesNotContain("JsonSerializer.Serialize(body, _writeJsonOptions)", source);
            Assert.DoesNotContain("new JsonStringEnumConverter()", source);
        }

        Assert.Contains("EmbyApiJsonContext", embyApiClientSource);
        Assert.Contains("DevelopmentDiagnosticsJsonContext", qualitySource);
        Assert.DoesNotContain("DevelopmentDiagnosticsJsonContext", coreSource);
        Assert.DoesNotContain("PlaybackQualityJsonContext", coreSource);
        Assert.Contains("PlaybackQualityJsonContext", playbackQualitySerializerSource);
        Assert.Contains("JsonSerializerContext", coreSource);
        Assert.Contains("JsonSerializable", coreSource);
    }

    private static string ReadSources(string project)
    {
        var root = Path.Combine(FindRepositoryRoot(), "src", project);
        var sources = Directory.GetFiles(root, "*.cs", SearchOption.AllDirectories);
        return string.Join(Environment.NewLine, Array.ConvertAll(sources, File.ReadAllText));
    }

    private static string ReadSource(string project, string folder, string file) =>
        File.ReadAllText(Path.Combine(FindRepositoryRoot(), "src", project, folder, file));

    private static string FindRepositoryRoot()
    {
        var directory = new DirectoryInfo(AppContext.BaseDirectory);
        while (directory != null)
        {
            if (File.Exists(Path.Combine(directory.FullName, "tools", "Generate-AppIconAssets.ps1")))
            {
                return directory.FullName;
            }

            directory = directory.Parent;
        }

        throw new InvalidOperationException("Repository root not found.");
    }
}
