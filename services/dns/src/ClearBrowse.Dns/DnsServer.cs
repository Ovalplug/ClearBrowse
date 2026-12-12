using System.Collections.Concurrent;
using System.Net;
using System.Net.Sockets;

namespace ClearBrowse.Dns;

public sealed record DnsServerOptions
{
  public IReadOnlyList<IPAddress> ListenAddresses { get; init; } =
      [IPAddress.Loopback, IPAddress.IPv6Loopback];

  public int Port { get; init; } = 53;

  public int MaximumConcurrentQueries { get; init; } = 256;
}

public sealed class DnsServer : IAsyncDisposable
{
  private readonly DnsResolver _resolver;
  private readonly DnsServerOptions _options;
  private readonly ConcurrentDictionary<long, Task> _activeOperations = [];
  private readonly List<Task> _listeners = [];
  private readonly List<IDisposable> _sockets = [];
  private readonly SemaphoreSlim _queries;
  private CancellationTokenSource? _lifetime;
  private bool _started;
  private bool _disposed;
  private long _operationId;
  private Exception? _lastFailure;

  public DnsServer(DnsResolver resolver, DnsServerOptions options)
  {
    ArgumentNullException.ThrowIfNull(resolver);
    ArgumentNullException.ThrowIfNull(options);
    ArgumentOutOfRangeException.ThrowIfLessThan(options.MaximumConcurrentQueries, 1);
    if (options.ListenAddresses.Count == 0)
    {
      throw new ArgumentException("At least one listen address is required.", nameof(options));
    }

    _resolver = resolver;
    _options = options;
    _queries = new SemaphoreSlim(
        options.MaximumConcurrentQueries,
        options.MaximumConcurrentQueries);
  }

  public Exception? LastFailure => Volatile.Read(ref _lastFailure);

  public async Task StartAsync()
  {
    ObjectDisposedException.ThrowIf(_disposed, this);
    if (_started)
    {
      throw new InvalidOperationException("DNS server is already started.");
    }

    _lifetime = new CancellationTokenSource();
    _started = true;
    foreach (var address in _options.ListenAddresses)
    {
      var endpoint = new IPEndPoint(address, _options.Port);
      var udp = new Socket(address.AddressFamily, SocketType.Dgram, ProtocolType.Udp);
      var tcp = new Socket(address.AddressFamily, SocketType.Stream, ProtocolType.Tcp);
      try
      {
        udp.Bind(endpoint);
        tcp.Bind(endpoint);
        tcp.Listen(_options.MaximumConcurrentQueries);
      }
      catch
      {
        udp.Dispose();
        tcp.Dispose();
        await StopAsync().ConfigureAwait(false);
        throw;
      }

      _sockets.Add(udp);
      _sockets.Add(tcp);
      _listeners.Add(ListenUdpAsync(udp, _lifetime.Token));
      _listeners.Add(ListenTcpAsync(tcp, _lifetime.Token));
    }
  }

  public async Task StopAsync()
  {
    if (_lifetime is null)
    {
      return;
    }

    await _lifetime.CancelAsync().ConfigureAwait(false);
    foreach (var socket in _sockets)
    {
      socket.Dispose();
    }

    var listeners = _listeners.ToArray();
    await Task.WhenAll(listeners).ConfigureAwait(false);
    await Task.WhenAll(_activeOperations.Values.ToArray()).ConfigureAwait(false);
    _started = false;
  }

  public async ValueTask DisposeAsync()
  {
    if (_disposed)
    {
      return;
    }

    await StopAsync().ConfigureAwait(false);
    _lifetime?.Dispose();
    _queries.Dispose();
    _disposed = true;
  }

  private async Task ListenUdpAsync(Socket socket, CancellationToken cancellationToken)
  {
    while (!cancellationToken.IsCancellationRequested)
    {
      try
      {
        var buffer = GC.AllocateUninitializedArray<byte>(DnsWire.MaxUdpMessageLength);
        var received = await socket.ReceiveFromAsync(
            buffer,
            SocketFlags.None,
            socket.LocalEndPoint!,
            cancellationToken).ConfigureAwait(false);
        var payload = buffer[..received.ReceivedBytes];
        TrackOperation(
            () => ProcessUdpAsync(socket, payload, received.RemoteEndPoint, cancellationToken));
      }
      catch (OperationCanceledException) when (cancellationToken.IsCancellationRequested)
      {
        break;
      }
      catch (ObjectDisposedException) when (cancellationToken.IsCancellationRequested)
      {
        break;
      }
      catch (SocketException) when (cancellationToken.IsCancellationRequested)
      {
        break;
      }
      catch (Exception exception) when (
          exception is SocketException or ObjectDisposedException)
      {
        Interlocked.Exchange(ref _lastFailure, exception);
        break;
      }
    }
  }

  private async Task ListenTcpAsync(Socket listener, CancellationToken cancellationToken)
  {
    while (!cancellationToken.IsCancellationRequested)
    {
      try
      {
        var connection = await listener.AcceptAsync(cancellationToken).ConfigureAwait(false);
        TrackOperation(() => ProcessTcpAsync(connection, cancellationToken));
      }
      catch (OperationCanceledException) when (cancellationToken.IsCancellationRequested)
      {
        break;
      }
      catch (ObjectDisposedException) when (cancellationToken.IsCancellationRequested)
      {
        break;
      }
      catch (SocketException) when (cancellationToken.IsCancellationRequested)
      {
        break;
      }
      catch (Exception exception) when (
          exception is SocketException or ObjectDisposedException)
      {
        Interlocked.Exchange(ref _lastFailure, exception);
        break;
      }
    }
  }

  private async Task ProcessUdpAsync(
      Socket socket,
      byte[] request,
      EndPoint endpoint,
      CancellationToken cancellationToken)
  {
    await _queries.WaitAsync(cancellationToken).ConfigureAwait(false);
    try
    {
      var response = await _resolver.ResolveAsync(request, cancellationToken).ConfigureAwait(false);
      await socket.SendToAsync(response, SocketFlags.None, endpoint, cancellationToken)
          .ConfigureAwait(false);
    }
    catch (OperationCanceledException) when (cancellationToken.IsCancellationRequested)
    {
    }
    finally
    {
      _queries.Release();
    }
  }

  private async Task ProcessTcpAsync(Socket connection, CancellationToken cancellationToken)
  {
    using (connection)
    {
      try
      {
        var lengthBytes = new byte[2];
        await ReadExactlyAsync(connection, lengthBytes, cancellationToken).ConfigureAwait(false);
        var length = (lengthBytes[0] << 8) | lengthBytes[1];
        if (length is 0 or > DnsWire.MaxTcpMessageLength)
        {
          return;
        }

        var request = new byte[length];
        await ReadExactlyAsync(connection, request, cancellationToken).ConfigureAwait(false);
        await _queries.WaitAsync(cancellationToken).ConfigureAwait(false);
        try
        {
          var response = await _resolver.ResolveAsync(request, cancellationToken).ConfigureAwait(false);
          var frame = new byte[response.Length + 2];
          frame[0] = (byte)(response.Length >> 8);
          frame[1] = (byte)response.Length;
          response.CopyTo(frame.AsSpan(2));
          await WriteAllAsync(connection, frame, cancellationToken).ConfigureAwait(false);
        }
        finally
        {
          _queries.Release();
        }
      }

      catch (OperationCanceledException) when (cancellationToken.IsCancellationRequested)
      {
      }
      catch (SocketException) when (cancellationToken.IsCancellationRequested)
      {
      }
    }
  }

  private void TrackOperation(Func<Task> operation)
  {
    var id = Interlocked.Increment(ref _operationId);
    var tracked = RunAsync();
    _activeOperations.TryAdd(id, tracked);
    if (tracked.IsCompleted)
    {
      _activeOperations.TryRemove(id, out _);
    }

    async Task RunAsync()
    {
      await Task.Yield();
      try
      {
        await operation().ConfigureAwait(false);
      }
      catch (Exception exception) when (exception is not OperationCanceledException)
      {
        Interlocked.Exchange(ref _lastFailure, exception);
      }
      finally
      {
        _activeOperations.TryRemove(id, out _);
      }
    }
  }

  private static async Task ReadExactlyAsync(
      Socket socket,
      Memory<byte> destination,
      CancellationToken cancellationToken)
  {
    var offset = 0;
    while (offset < destination.Length)
    {
      var read = await socket.ReceiveAsync(destination[offset..], cancellationToken).ConfigureAwait(false);
      if (read == 0)
      {
        throw new EndOfStreamException();
      }

      offset += read;
    }
  }

  private static async Task WriteAllAsync(
      Socket socket,
      ReadOnlyMemory<byte> bytes,
      CancellationToken cancellationToken)
  {
    var offset = 0;
    while (offset < bytes.Length)
    {
      var sent = await socket.SendAsync(bytes[offset..], cancellationToken).ConfigureAwait(false);
      if (sent == 0)
      {
        throw new EndOfStreamException();
      }

      offset += sent;
    }
  }
}
