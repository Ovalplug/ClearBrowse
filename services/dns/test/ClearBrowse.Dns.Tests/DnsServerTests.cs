using System.Net;
using System.Net.Sockets;

namespace ClearBrowse.Dns.Tests;

public sealed class DnsServerTests
{
  [Fact]
  public async Task Server_ServesUdpTcpAndStopsCleanly()
  {
    var port = FindAvailablePort();
    var upstream = new ImmediateUpstream();
    var resolver = new DnsResolver(DnsRuleSet.Empty, upstream);
    await using var server = new DnsServer(
        resolver,
        new DnsServerOptions
        {
          ListenAddresses = [IPAddress.Loopback],
          Port = port,
        });
    await server.StartAsync();

    var udpResponse = await QueryUdpAsync(port, DnsMessages.Query(30, "udp.example"));
    var tcpResponse = await QueryTcpAsync(port, DnsMessages.Query(31, "tcp.example"));

    Assert.Equal(0, DnsMessages.ResponseCode(udpResponse));
    Assert.Equal(0, DnsMessages.ResponseCode(tcpResponse));
    Assert.Null(server.LastFailure);

    await server.StopAsync();
  }

  private static async Task<byte[]> QueryUdpAsync(int port, byte[] request)
  {
    using var client = new UdpClient(AddressFamily.InterNetwork);
    var endpoint = new IPEndPoint(IPAddress.Loopback, port);
    await client.SendAsync(request, endpoint, CancellationToken.None);
    var result = await client.ReceiveAsync(CancellationToken.None);
    return result.Buffer;
  }

  private static async Task<byte[]> QueryTcpAsync(int port, byte[] request)
  {
    using var client = new TcpClient(AddressFamily.InterNetwork);
    await client.ConnectAsync(
        IPAddress.Loopback,
        port,
        CancellationToken.None);
    await using var stream = client.GetStream();
    var frame = new byte[request.Length + 2];
    frame[0] = (byte)(request.Length >> 8);
    frame[1] = (byte)request.Length;
    request.CopyTo(frame.AsSpan(2));
    await stream.WriteAsync(frame, CancellationToken.None);

    var length = new byte[2];
    await stream.ReadExactlyAsync(length, CancellationToken.None);
    var response = new byte[(length[0] << 8) | length[1]];
    await stream.ReadExactlyAsync(response, CancellationToken.None);
    return response;
  }

  private static int FindAvailablePort()
  {
    using var listener = new TcpListener(IPAddress.Loopback, 0);
    listener.Start();
    return ((IPEndPoint)listener.LocalEndpoint).Port;
  }

  private sealed class ImmediateUpstream : IDnsUpstream
  {
    public Task<byte[]> ExchangeAsync(byte[] request, CancellationToken cancellationToken)
    {
      return Task.FromResult(DnsMessages.Response(request));
    }
  }
}
