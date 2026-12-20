using System;
using System.IO;
using Xunit;

namespace NoiraPlayer.Core.Tests.Design;

public sealed class ModernPlaybackBoundaryContractTests
{
    [Fact]
    public void Development_Workflow_Separates_Toolchain_And_Playback_Changes()
    {
        var workflow = ReadRepositoryFile("docs", "development-workflow.md");
        Assert.Contains("## 定位播放回归", workflow, StringComparison.Ordinal);

        Assert.Contains("宿主与工具链、评测工具、原生诊断、播放策略", workflow, StringComparison.Ordinal);
        Assert.Contains("同一媒体、同一播放代码，只换工具链", workflow, StringComparison.Ordinal);
        Assert.Contains("同一工具链、同一媒体，只换播放策略", workflow, StringComparison.Ordinal);
        Assert.Contains("工具链变更只处理构建、宿主接入和诊断", workflow, StringComparison.Ordinal);
        Assert.Contains("选源、转码与直连策略、解码重试、缓冲饥饿和帧节奏的行为修复应独立提交", workflow, StringComparison.Ordinal);
        Assert.Contains("qa/playback-core-quality-validation.md#比较候选版本", workflow, StringComparison.Ordinal);
    }

    [Fact]
    public void Native_Double_Eagain_Path_Retains_The_Packet_And_Bounds_Recovery()
    {
        var source = ReadRepositoryFile(
            "src",
            "NoiraPlayer.Native",
            "Media",
            "VideoDecoder.cpp");
        var header = ReadRepositoryFile(
            "src",
            "NoiraPlayer.Native",
            "Media",
            "VideoDecoder.h");
        var block = SliceFrom(
            source,
            "if (sendResult == AVERROR(EAGAIN))",
            "AppendNativePlaybackDiagnostic(CreatePacketDiagnostic(\n                    L\"VideoDecoder.SendPacket failed\"");

        var retryIndex = block.IndexOf("VideoDecoder.SendPacket eagain retry", StringComparison.Ordinal);
        var continueIndex = block.IndexOf("continue;", retryIndex, StringComparison.Ordinal);
        var exhaustedIndex = block.IndexOf("VideoDecoder.SendPacket eagain exhausted", StringComparison.Ordinal);
        var throwIndex = block.IndexOf("throw winrt::hresult_error(", StringComparison.Ordinal);
        var failureMessageIndex = block.IndexOf(
            "FFmpeg video decoder made no progress after bounded packet recovery.",
            StringComparison.Ordinal);

        Assert.Contains("DecoderEagainRecovery m_decoderEagainRecovery", header, StringComparison.Ordinal);
        Assert.Contains("m_decoderEagainRecovery.RecordSendPacketEagain()", block, StringComparison.Ordinal);
        Assert.True(retryIndex >= 0, "double-EAGAIN recovery must emit searchable retry diagnostics.");
        Assert.True(continueIndex > retryIndex, "the same packet must be retried while recovery remains bounded.");
        Assert.True(exhaustedIndex > continueIndex, "retry exhaustion must remain distinguishable from recovery.");
        Assert.True(throwIndex > exhaustedIndex, "exhausted double-EAGAIN recovery must still fail.");
        Assert.True(failureMessageIndex > throwIndex, "the bounded-recovery failure message must remain on the thrown error.");
    }

    private static string SliceFrom(string source, string start, string end)
    {
        var startIndex = source.IndexOf(start, StringComparison.Ordinal);
        Assert.True(startIndex >= 0, "Expected start marker was not found.");

        var endIndex = source.IndexOf(end, startIndex, StringComparison.Ordinal);
        Assert.True(endIndex > startIndex, "Expected end marker was not found after start marker.");

        return source.Substring(startIndex, endIndex - startIndex);
    }

    private static string ReadRepositoryFile(params string[] segments)
    {
        var parts = new string[segments.Length + 1];
        parts[0] = FindRepositoryRoot();
        Array.Copy(segments, 0, parts, 1, segments.Length);
        return File.ReadAllText(Path.Combine(parts))
            .Replace("\r\n", "\n", StringComparison.Ordinal)
            .Replace("\r", "\n", StringComparison.Ordinal);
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
