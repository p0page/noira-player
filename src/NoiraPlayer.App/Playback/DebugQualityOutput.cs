#if DEBUG
using System;
using System.Threading.Tasks;
using NoiraPlayer.App.Services;
using NoiraPlayer.Core.PlaybackQuality;
using Windows.Storage;

namespace NoiraPlayer.App.Playback
{
    internal sealed class DebugQualityOutput : IDebugQualityOutput
    {
        public Task LogAsync(string message) => PlaybackDiagnosticsLog.WriteLineAsync(message);

        public async Task<string> WriteQualityRunReportAsync(
            string runId,
            PlaybackQualityRunResult result)
        {
            var reportRelativePath = PlaybackQualityCapturedReportPath.GetReportRelativePath(runId);
            var qualityRunFolder = await ApplicationData.Current.LocalFolder.CreateFolderAsync(
                "quality-run",
                CreationCollisionOption.OpenIfExists);
            var capturedFolder = await qualityRunFolder.CreateFolderAsync(
                "captured",
                CreationCollisionOption.OpenIfExists);
            var folder = await EnsureQualityRunFolderPathAsync(capturedFolder, reportRelativePath);
            var fileName = GetQualityRunFileName(reportRelativePath);
            var file = await folder.CreateFileAsync(
                fileName,
                CreationCollisionOption.ReplaceExisting);

            await FileIO.WriteTextAsync(file, PlaybackQualityReportSerializer.Serialize(result));
            return "quality-run/captured/" + reportRelativePath;
        }

        private static async Task<StorageFolder> EnsureQualityRunFolderPathAsync(
            StorageFolder root,
            string relativePath)
        {
            var folder = root;
            var segments = relativePath.Split('/');
            for (var index = 0; index < segments.Length - 1; index++)
            {
                folder = await folder.CreateFolderAsync(
                    segments[index],
                    CreationCollisionOption.OpenIfExists);
            }

            return folder;
        }

        private static string GetQualityRunFileName(string relativePath)
        {
            var segments = relativePath.Split('/');
            return segments[segments.Length - 1];
        }

        public async Task WriteQualityRunCommandResultAsync(
            string status,
            string detail)
        {
            try
            {
                var file = await ApplicationData.Current.LocalFolder.CreateFileAsync(
                    "dev-command-result.txt",
                    CreationCollisionOption.ReplaceExisting);
                await FileIO.WriteTextAsync(file, status + Environment.NewLine + (detail ?? ""));
            }
            catch
            {
            }
        }
    }
}
#endif
