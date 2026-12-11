namespace ClearBrowse.Dns;

public sealed record DnsResolverOptions
{
  public TimeSpan MaximumCacheLifetime { get; init; } = TimeSpan.FromMinutes(5);
}

public sealed class DnsResolver
{
  private readonly DnsCache _cache;
  private readonly IDnsUpstream _upstream;
  private readonly DnsResolverOptions _options;
  private readonly DnsRuleSet _rules;

  public DnsResolver(
      DnsRuleSet rules,
      IDnsUpstream upstream,
      DnsCache? cache = null,
      DnsResolverOptions? options = null)
  {
    ArgumentNullException.ThrowIfNull(rules);
    ArgumentNullException.ThrowIfNull(upstream);

    _rules = rules;
    _upstream = upstream;
    _cache = cache ?? new DnsCache();
    _options = options ?? new DnsResolverOptions();
    if (_options.MaximumCacheLifetime <= TimeSpan.Zero)
    {
      throw new ArgumentOutOfRangeException(
          nameof(options),
          "Maximum cache lifetime must be greater than zero.");
    }
  }

  public async Task<byte[]> ResolveAsync(byte[] request, CancellationToken cancellationToken)
  {
    ArgumentNullException.ThrowIfNull(request);
    if (!DnsWire.TryParseQuery(request, out var query) || query is null)
    {
      return DnsWire.HeaderErrorResponse(request, responseCode: 1);
    }

    if (_rules.Evaluate(query.Domain) == DnsMatchAction.Block)
    {
      return DnsWire.ErrorResponse(query, responseCode: 3);
    }

    if (_cache.TryGet(query.CacheKey, request, out var cached))
    {
      return cached;
    }

    try
    {
      var response = await _upstream.ExchangeAsync(request, cancellationToken).ConfigureAwait(false);
      if (!DnsWire.IsValidResponse(request, response))
      {
        return DnsWire.ErrorResponse(query, responseCode: 2);
      }

      _cache.Store(
          query.CacheKey,
          response,
          DnsWire.CacheLifetime(response, _options.MaximumCacheLifetime));
      return response;
    }
    catch (DnsUpstreamException)
    {
      return DnsWire.ErrorResponse(query, responseCode: 2);
    }
  }
}
