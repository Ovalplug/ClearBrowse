using System.Collections.Concurrent;

namespace ClearBrowse.Dns;

public sealed class DnsCache
{
  private readonly ConcurrentDictionary<string, Entry> _entries = new(StringComparer.Ordinal);
  private readonly int _maximumEntries;
  private readonly TimeProvider _timeProvider;

  public DnsCache(int maximumEntries = 10_000, TimeProvider? timeProvider = null)
  {
    ArgumentOutOfRangeException.ThrowIfLessThan(maximumEntries, 1);
    _maximumEntries = maximumEntries;
    _timeProvider = timeProvider ?? TimeProvider.System;
  }

  public bool TryGet(string key, byte[] request, out byte[] response)
  {
    response = [];
    if (!_entries.TryGetValue(key, out var entry)
        || entry.ExpiresAt <= _timeProvider.GetUtcNow())
    {
      _entries.TryRemove(key, out _);
      return false;
    }

    if (!DnsWire.TryWithTransactionId(entry.Response, request, out response)
        || !DnsWire.TryAgeTtls(response, _timeProvider.GetUtcNow() - entry.StoredAt))
    {
      return false;
    }

    return true;
  }

  public void Store(string key, byte[] response, TimeSpan lifetime)
  {
    if (lifetime <= TimeSpan.Zero)
    {
      return;
    }

    RemoveExpired();
    if (_entries.Count >= _maximumEntries && !_entries.ContainsKey(key))
    {
      var oldest = _entries.OrderBy(pair => pair.Value.ExpiresAt).FirstOrDefault();
      if (oldest.Key is not null)
      {
        _entries.TryRemove(oldest.Key, out _);
      }
    }

    var copy = response.ToArray();
    var now = _timeProvider.GetUtcNow();
    _entries[key] = new Entry(copy, now, now + lifetime);
  }

  private void RemoveExpired()
  {
    var now = _timeProvider.GetUtcNow();
    foreach (var pair in _entries)
    {
      if (pair.Value.ExpiresAt <= now)
      {
        _entries.TryRemove(pair.Key, out _);
      }
    }
  }

  private sealed record Entry(byte[] Response, DateTimeOffset StoredAt, DateTimeOffset ExpiresAt);
}
