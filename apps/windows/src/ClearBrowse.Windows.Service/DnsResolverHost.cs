using ClearBrowse.Dns;
using System.Net;

namespace ClearBrowse.Windows.Service;

public sealed class DnsResolverHost : IResolverHost
{
  private readonly string _rulePath;
  private DnsServer? _server;
  private string? _lastFailure;

  public DnsResolverHost(string rulePath)
  {
    _rulePath = rulePath;
  }

  public string? LastFailure => _server?.LastFailure?.Message ?? _lastFailure;

  public async Task StartAsync(
      string upstreamAddress,
      CancellationToken cancellationToken)
  {
    if (_server is not null)
    {
      return;
    }

    if (!IPAddress.TryParse(upstreamAddress, out var upstream) || IPAddress.IsLoopback(upstream))
    {
      throw new ArgumentException("Upstream must be a valid non-loopback IP address.");
    }

    var rules = await DnsRuleFile.LoadAsync(_rulePath, cancellationToken).ConfigureAwait(false);
    var upstreamClient = new UdpTcpDnsUpstream(
        new IPEndPoint(upstream, 53),
        TimeSpan.FromSeconds(4));
    var resolver = new DnsResolver(rules, upstreamClient);
    var server = new DnsServer(
        resolver,
        new DnsServerOptions
        {
          ListenAddresses = [IPAddress.Loopback, IPAddress.IPv6Loopback],
          Port = 53,
        });
    try
    {
      await server.StartAsync().ConfigureAwait(false);
      _server = server;
      _lastFailure = null;
    }
    catch
    {
      await server.DisposeAsync().ConfigureAwait(false);
      throw;
    }
  }

  public async Task StopAsync(CancellationToken cancellationToken)
  {
    cancellationToken.ThrowIfCancellationRequested();
    if (_server is null)
    {
      return;
    }

    _lastFailure = _server.LastFailure?.Message;
    await _server.DisposeAsync().ConfigureAwait(false);
    _server = null;
  }
}
