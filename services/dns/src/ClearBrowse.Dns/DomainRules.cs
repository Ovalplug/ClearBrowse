using System.Globalization;

namespace ClearBrowse.Dns;

public enum DnsRuleAction
{
  Block,
  Allow,
}

public enum DnsRuleSource
{
  List,
  User,
}

public sealed record DnsDomainRule(
    string Domain,
    DnsRuleAction Action,
    DnsRuleSource Source = DnsRuleSource.List,
    bool IncludeSubdomains = true);

public enum DnsMatchAction
{
  None,
  Block,
  Allow,
}

public sealed record DnsRuleDiagnostic(string Code, int SourceIndex, string Message);

public sealed record DnsRuleCompilation(
    DnsRuleSet RuleSet,
    IReadOnlyList<DnsRuleDiagnostic> Diagnostics);

public sealed class DnsRuleSet
{
  private readonly Entry[] _entries;

  private DnsRuleSet(Entry[] entries)
  {
    _entries = entries;
  }

  public static DnsRuleCompilation Compile(IEnumerable<DnsDomainRule> rules)
  {
    ArgumentNullException.ThrowIfNull(rules);

    var entries = new List<Entry>();
    var diagnostics = new List<DnsRuleDiagnostic>();
    var index = 0;

    foreach (var rule in rules)
    {
      if (!TryNormalizeDomain(rule.Domain, out var domain))
      {
        diagnostics.Add(
            new DnsRuleDiagnostic(
                "SAFE_DOMAIN_ONLY",
                index,
                "DNS rules require a single normalized domain without paths or wildcards."));
        index++;
        continue;
      }

      entries.Add(new Entry(domain, rule.Action, rule.Source, rule.IncludeSubdomains));
      index++;
    }

    return new DnsRuleCompilation(new DnsRuleSet([.. entries]), diagnostics);
  }

  public static DnsRuleSet Empty { get; } = new([]);

  public DnsMatchAction Evaluate(string domain)
  {
    if (!TryNormalizeDomain(domain, out var normalized))
    {
      return DnsMatchAction.None;
    }

    var bestPriority = -1;
    var action = DnsMatchAction.None;
    foreach (var entry in _entries)
    {
      var matches = normalized == entry.Domain
          || (entry.IncludeSubdomains && normalized.EndsWith($".{entry.Domain}", StringComparison.Ordinal));
      if (!matches)
      {
        continue;
      }

      var priority = (entry.Source, entry.Action) switch
      {
        (DnsRuleSource.User, DnsRuleAction.Allow) => 4,
        (DnsRuleSource.User, DnsRuleAction.Block) => 3,
        (DnsRuleSource.List, DnsRuleAction.Allow) => 2,
        _ => 1,
      };

      if (priority <= bestPriority)
      {
        continue;
      }

      bestPriority = priority;
      action = entry.Action == DnsRuleAction.Allow ? DnsMatchAction.Allow : DnsMatchAction.Block;
    }

    return action;
  }

  internal static bool TryNormalizeDomain(string? value, out string domain)
  {
    domain = string.Empty;
    if (string.IsNullOrWhiteSpace(value) || value.Length > 253)
    {
      return false;
    }

    var candidate = value.Trim().TrimEnd('.');
    if (candidate.Length is 0 or > 253
        || candidate.Contains('/', StringComparison.Ordinal)
        || candidate.Contains(':', StringComparison.Ordinal)
        || candidate.Contains('*', StringComparison.Ordinal)
        || candidate[0] == '.'
        || candidate.Contains("..", StringComparison.Ordinal))
    {
      return false;
    }

    try
    {
      candidate = new IdnMapping().GetAscii(candidate).ToLowerInvariant();
    }
    catch (ArgumentException)
    {
      return false;
    }

    foreach (var label in candidate.Split('.'))
    {
      if (label.Length is 0 or > 63
          || label[0] == '-'
          || label[^1] == '-'
          || label.Any(character => !IsAsciiLetterOrDigit(character) && character != '-'))
      {
        return false;
      }
    }

    domain = candidate;
    return true;
  }

  private static bool IsAsciiLetterOrDigit(char character)
  {
    return (character >= 'a' && character <= 'z')
        || (character >= '0' && character <= '9');
  }

  private sealed record Entry(
      string Domain,
      DnsRuleAction Action,
      DnsRuleSource Source,
      bool IncludeSubdomains);
}
