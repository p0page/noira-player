using System.Threading.Tasks;

namespace NoiraPlayer.Core.Playback
{
    public interface IExternalSubtitlePlayback
    {
        Task SwitchExternalSubtitleAsync(int index, string text);
    }

    public interface IPlaybackStreamSwitchingBackend
    {
        Task SwitchAudioStreamAsync(int audioStreamIndex);

        Task SwitchSubtitleStreamAsync(int? subtitleStreamIndex);
    }
}
