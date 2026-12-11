using System.Buffers.Binary;

namespace ClearBrowse.Dns.Tests;

public sealed class DnsResolverTests
{
  [Fact]
  public async Task ResolveAsync_ReturnsFormErrorForMalformedRequest()
  {
    var resolver = new DnsResolver(DnsRuleSet.Empty, new StubUpstream());

    var response = await resolver.ResolveAsync([1, 2], CancellationToken.None);

    Assert.Equal(1, DnsMessages.ResponseCode(response));
    Assert.Equal(DnsWire.HeaderLength, response.Length);
  }

  [Fact]
  public async Task ResolveAsync_BlocksWithoutCallingUpstream()
  {
    var upstream = new StubUpstream();
    var rules = DnsRuleSet.Compile([
        new DnsDomainRule("ads.example", DnsRuleAction.Block),
        ]).RuleSet;
    var resolver = new DnsResolver(rules, upstream);

    var request = DnsMessages.Query(10, "tracker.ads.example");
    var response = await resolver.ResolveAsync(
        request,
        CancellationToken.None);

    Assert.Equal(3, DnsMessages.ResponseCode(response));
    Assert.Equal(request.Length, response.Length);
    Assert.Equal(request[12..], response[12..]);
    Assert.Equal(0, upstream.CallCount);
  }

  [Fact]
  public async Task ResolveAsync_ForwardsAllowedDomain()
  {
    var upstream = new StubUpstream(request => DnsMessages.Response(request));
    var rules = DnsRuleSet.Compile([
        new DnsDomainRule("example", DnsRuleAction.Block),
            new DnsDomainRule("allowed.example", DnsRuleAction.Allow),
        ]).RuleSet;
    var resolver = new DnsResolver(rules, upstream);

    var response = await resolver.ResolveAsync(
        DnsMessages.Query(11, "allowed.example"),
        CancellationToken.None);

    Assert.Equal(0, DnsMessages.ResponseCode(response));
    Assert.Equal(1, upstream.CallCount);
  }

  [Fact]
  public async Task ResolveAsync_ReturnsServerFailureWhenUpstreamFails()
  {
    var upstream = new StubUpstream(_ => throw new DnsUpstreamException("unavailable"));
    var resolver = new DnsResolver(DnsRuleSet.Empty, upstream);

    var response = await resolver.ResolveAsync(
        DnsMessages.Query(12, "example.test"),
        CancellationToken.None);

    Assert.Equal(2, DnsMessages.ResponseCode(response));
  }

  [Fact]
  public async Task ResolveAsync_CachesAndRewritesTransactionId()
  {
    var upstream = new StubUpstream(request => DnsMessages.Response(request));
    var resolver = new DnsResolver(DnsRuleSet.Empty, upstream);

    await resolver.ResolveAsync(
        DnsMessages.Query(20, "cached.example"),
        CancellationToken.None);
    var cached = await resolver.ResolveAsync(
        DnsMessages.Query(21, "cached.example"),
        CancellationToken.None);

    Assert.Equal(1, upstream.CallCount);
    Assert.Equal(21, BinaryPrimitives.ReadUInt16BigEndian(cached));
  }

  [Fact]
  public async Task ResolveAsync_AgesCachedTtls()
  {
    var time = new TestTimeProvider();
    var upstream = new StubUpstream(request => DnsMessages.Response(request, ttl: 60));
    var resolver = new DnsResolver(
        DnsRuleSet.Empty,
        upstream,
        new DnsCache(timeProvider: time));
    var firstRequest = DnsMessages.Query(22, "aging.example");
    await resolver.ResolveAsync(firstRequest, CancellationToken.None);
    time.Advance(TimeSpan.FromSeconds(10));

    var cached = await resolver.ResolveAsync(
        DnsMessages.Query(23, "aging.example"),
        CancellationToken.None);

    Assert.Equal(50U, BinaryPrimitives.ReadUInt32BigEndian(cached.AsSpan(firstRequest.Length + 6)));
    Assert.Equal(1, upstream.CallCount);
  }

  [Fact]
  public async Task ResolveAsync_PropagatesCallerCancellation()
  {
    var upstream = new StubUpstream(
        (_, cancellationToken) =>
            Task.FromCanceled<byte[]>(cancellationToken));
    var resolver = new DnsResolver(DnsRuleSet.Empty, upstream);
    using var cancellation = new CancellationTokenSource();
    cancellation.Cancel();

    await Assert.ThrowsAnyAsync<OperationCanceledException>(
        () => resolver.ResolveAsync(
            DnsMessages.Query(24, "cancelled.example"),
            cancellation.Token));
  }

  [Fact]
  public async Task ResolveAsync_HandlesConcurrentRequestsWithoutSerializing()
  {
    var upstream = new StubUpstream(
        async (request, cancellationToken) =>
        {
          await Task.Delay(10, cancellationToken);
          return DnsMessages.Response(request);
        });
    var resolver = new DnsResolver(DnsRuleSet.Empty, upstream);
    var requests = Enumerable.Range(0, 64)
        .Select(index => resolver.ResolveAsync(
            DnsMessages.Query((ushort)index, $"host-{index}.example"),
            CancellationToken.None));

    var responses = await Task.WhenAll(requests);

    Assert.All(responses, response => Assert.Equal(0, DnsMessages.ResponseCode(response)));
    Assert.Equal(64, upstream.CallCount);
  }

  private sealed class StubUpstream : IDnsUpstream
  {
    private readonly Func<byte[], CancellationToken, Task<byte[]>> _handler;
    private int _callCount;

    public StubUpstream()
        : this(request => DnsMessages.Response(request))
    {
    }

    public StubUpstream(Func<byte[], byte[]> handler)
        : this((request, _) => Task.FromResult(handler(request)))
    {
    }

    public StubUpstream(Func<byte[], CancellationToken, Task<byte[]>> handler)
    {
      _handler = handler;
    }

    public int CallCount => Volatile.Read(ref _callCount);

    public async Task<byte[]> ExchangeAsync(
        byte[] request,
        CancellationToken cancellationToken)
    {
      Interlocked.Increment(ref _callCount);
      return await _handler(request, cancellationToken).ConfigureAwait(false);
    }
  }

  private sealed class TestTimeProvider : TimeProvider
  {
    private DateTimeOffset _now = new(2026, 1, 1, 0, 0, 0, TimeSpan.Zero);

    public override DateTimeOffset GetUtcNow()
    {
      return _now;
    }

    public void Advance(TimeSpan duration)
    {
      _now += duration;
    }
  }
}
