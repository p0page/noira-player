using System;
using System.Collections.Generic;
using System.Threading.Tasks;
using Image = (byte[] Bytes, string Mime);

namespace NoiraPlayer.Core.Emby;

// The WebView response remains no-store. Keep only compressed bytes, scoped to
// one authenticated session, and join simultaneous requests for the same size.
internal sealed class ArtworkCache
{
    private const int ByteLimit = 32 * 1024 * 1024;
    private const int EntryLimit = 256;
    private sealed class Entry
    {
        public readonly TaskCompletionSource<Image> Result = new(TaskCreationOptions.RunContinuationsAsynchronously);
        public long Expires;
        public int Size;
    }

    private readonly Dictionary<string, Entry> _entries = new();
    private readonly LinkedList<string> _recent = new();
    private (string Server, string User, string Token)? _session;
    private int _bytes;

    public void Clear()
    {
        lock (_entries)
        {
            _entries.Clear();
            _recent.Clear();
            _session = null;
            _bytes = 0;
        }
    }

    public Task<Image> GetAsync(EmbySession session, string key, Func<Task<Image>> fetch)
    {
        Entry entry;
        lock (_entries)
        {
            var identity = (session.ServerUrl, session.UserId, session.AccessToken);
            if (_session != identity)
            {
                Clear();
                _session = identity;
            }
            if (_entries.TryGetValue(key, out var saved))
            {
                if (saved.Expires == 0) return saved.Result.Task;
                if (saved.Expires > Environment.TickCount64)
                {
                    _recent.Remove(key);
                    _recent.AddLast(key);
                    return saved.Result.Task;
                }
                Remove(key);
            }
            entry = new Entry();
            _entries.Add(key, entry);
        }
        _ = LoadAsync(key, entry, fetch);
        return entry.Result.Task;
    }

    private async Task LoadAsync(string key, Entry entry, Func<Task<Image>> fetch)
    {
        try
        {
            var image = await fetch().ConfigureAwait(false);
            lock (_entries)
            {
                if (!_entries.TryGetValue(key, out var current) || current != entry)
                {
                    entry.Result.TrySetCanceled();
                    return;
                }
                entry.Size = image.Bytes.Length;
                entry.Expires = Environment.TickCount64 + 300_000;
                _bytes += entry.Size;
                _recent.AddLast(key);
                while (_bytes > ByteLimit || _recent.Count > EntryLimit) Remove(_recent.First!.Value);
                entry.Result.TrySetResult(image);
            }
        }
        catch (Exception error)
        {
            lock (_entries)
            {
                if (_entries.TryGetValue(key, out var current) && current == entry) _entries.Remove(key);
            }
            entry.Result.TrySetException(error);
        }
    }

    private void Remove(string key)
    {
        _bytes -= _entries[key].Size;
        _entries.Remove(key);
        _recent.Remove(key);
    }
}
