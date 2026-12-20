using System;

namespace NoiraPlayer.App.Web;

// UI-thread state shared by page navigation, host.ready and the readiness timer.
// A lost input must never be retried: the first post may already have executed.
internal sealed class WebInputSession
{
    private int _generation;
    private bool _listening;
    private int _returnId;

    public bool Ready { get; private set; }
    public bool Waiting => _listening && !Ready;
    public bool Returning => _returnId != 0;

    // Invalidate the clock without changing the in-flight acknowledgement ID.
    public int ResetTimer() => ++_generation;

    public void Close()
    {
        ++_generation;
        _listening = Ready = false;
    }

    public int Begin(bool playbackReturn)
    {
        Close();
        _listening = true;
        _returnId = playbackReturn ? _generation : 0;
        return _generation;
    }

    public bool Acknowledge(int returnId)
    {
        if (!_listening || Ready || returnId != _returnId) return false;
        Ready = true;
        return true;
    }

    public bool Expire(int generation)
    {
        if (generation != _generation || Ready || !_listening) return false;
        Close();
        return true;
    }

    public void Send(Action send, Action<Exception> recover)
    {
        if (!Ready) return;
        try { send(); }
        catch (Exception error)
        {
            Close();
            recover(error);
        }
    }
}
