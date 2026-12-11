using System.Net;
using System.Net.Sockets;

namespace ClearBrowse.Dns;

public interface IDnsUpstream
{
  Task<byte[]> ExchangeAsync(byte[] request, CancellationToken cancellationToken);
}

public sealed class DnsUpstreamException(string message, Exception? innerException = null)
    : Exception(message, innerException);

public sealed class UdpTcpDnsUpstream : IDnsUpstream
{
  private readonly IPEndPoint _endpoint;
  private readonly TimeSpan _timeout;

  public UdpTcpDnsUpstream(IPEndPoint endpoint, TimeSpan timeout)
  {
    ArgumentNullException.ThrowIfNull(endpoint);
    ArgumentOutOfRangeException.ThrowIfLessThanOrEqual(timeout, TimeSpan.Zero);

    _endpoint = endpoint;
    _timeout = timeout;
  }

  public async Task<byte[]> ExchangeAsync(byte[] request, CancellationToken cancellationToken)
  {
    var response = await ExchangeUdpAsync(request, cancellationToken).ConfigureAwait(false);
    return DnsWire.IsTruncated(response)
        ? await ExchangeTcpAsync(request, cancellationToken).ConfigureAwait(false)
        : response;
  }

  private async Task<byte[]> ExchangeUdpAsync(byte[] request, CancellationToken cancellationToken)
  {
    using var timeout = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
    timeout.CancelAfter(_timeout);
    using var socket = new Socket(_endpoint.AddressFamily, SocketType.Dgram, ProtocolType.Udp);

    try
    {
      await socket.ConnectAsync(_endpoint, timeout.Token).ConfigureAwait(false);
      await socket.SendAsync(request, timeout.Token).ConfigureAwait(false);
      var buffer = new byte[DnsWire.MaxUdpMessageLength];
      var received = await socket.ReceiveAsync(buffer, timeout.Token).ConfigureAwait(false);
      var response = buffer[..received];
      return DnsWire.IsValidResponse(request, response)
          ? response
          : throw new DnsUpstreamException("Upstream returned an invalid DNS transaction.");
    }
    catch (SocketException exception)
    {
      throw new DnsUpstreamException("Upstream DNS request failed or timed out.", exception);
    }
    catch (OperationCanceledException exception) when (!cancellationToken.IsCancellationRequested)
    {
      throw new DnsUpstreamException("Upstream DNS request failed or timed out.", exception);
    }
  }

  private async Task<byte[]> ExchangeTcpAsync(byte[] request, CancellationToken cancellationToken)
  {
    using var timeout = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
    timeout.CancelAfter(_timeout);
    using var socket = new Socket(_endpoint.AddressFamily, SocketType.Stream, ProtocolType.Tcp);

    try
    {
      await socket.ConnectAsync(_endpoint, timeout.Token).ConfigureAwait(false);
      await WriteAllAsync(socket, ToTcpFrame(request), timeout.Token).ConfigureAwait(false);

      var lengthBytes = new byte[2];
      await ReadExactlyAsync(socket, lengthBytes, timeout.Token).ConfigureAwait(false);
      var length = (lengthBytes[0] << 8) | lengthBytes[1];
      if (length is 0 or > DnsWire.MaxTcpMessageLength)
      {
        throw new DnsUpstreamException("Upstream returned an invalid TCP DNS frame length.");
      }

      var response = new byte[length];
      await ReadExactlyAsync(socket, response, timeout.Token).ConfigureAwait(false);
      return DnsWire.IsValidResponse(request, response)
          ? response
          : throw new DnsUpstreamException("Upstream returned an invalid DNS transaction.");
    }
    catch (SocketException exception)
    {
      throw new DnsUpstreamException("Upstream DNS request failed or timed out.", exception);
    }
    catch (OperationCanceledException exception) when (!cancellationToken.IsCancellationRequested)
    {
      throw new DnsUpstreamException("Upstream DNS request failed or timed out.", exception);
    }
  }

  private static byte[] ToTcpFrame(byte[] request)
  {
    var frame = new byte[request.Length + 2];
    frame[0] = (byte)(request.Length >> 8);
    frame[1] = (byte)request.Length;
    request.CopyTo(frame.AsSpan(2));
    return frame;
  }

  private static async Task WriteAllAsync(
      Socket socket,
      ReadOnlyMemory<byte> bytes,
      CancellationToken cancellationToken)
  {
    var offset = 0;
    while (offset < bytes.Length)
    {
      offset += await socket.SendAsync(bytes[offset..], cancellationToken).ConfigureAwait(false);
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
        throw new DnsUpstreamException("Upstream closed the TCP DNS connection.");
      }

      offset += read;
    }
  }
}
