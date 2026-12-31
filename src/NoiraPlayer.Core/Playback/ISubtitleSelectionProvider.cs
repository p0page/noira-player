namespace NoiraPlayer.Core.Playback;

/// <summary>Reads the current selection after opening or switching a track.
/// True with a null index means subtitles are off. False means the state is unknown.</summary>
public interface ISubtitleSelectionProvider
{
    bool TryGetSelectedSubtitle(out int? streamIndex);
}
