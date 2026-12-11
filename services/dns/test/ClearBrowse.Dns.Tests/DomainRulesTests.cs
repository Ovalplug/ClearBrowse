namespace ClearBrowse.Dns.Tests;

public sealed class DomainRulesTests
{
  [Fact]
  public void Compile_RejectsNonDomainInputs()
  {
    var result = DnsRuleSet.Compile([
        new DnsDomainRule("ads.example/path", DnsRuleAction.Block),
            new DnsDomainRule("*.example", DnsRuleAction.Block),
        ]);

    Assert.Equal(2, result.Diagnostics.Count);
    Assert.All(result.Diagnostics, diagnostic => Assert.Equal("SAFE_DOMAIN_ONLY", diagnostic.Code));
  }

  [Fact]
  public void Evaluate_PreservesSharedPrecedence()
  {
    var rules = DnsRuleSet.Compile([
        new DnsDomainRule("example.com", DnsRuleAction.Block),
            new DnsDomainRule("safe.example.com", DnsRuleAction.Allow),
            new DnsDomainRule("blocked.example.com", DnsRuleAction.Block, DnsRuleSource.User),
        ]).RuleSet;

    Assert.Equal(DnsMatchAction.Block, rules.Evaluate("shop.example.com"));
    Assert.Equal(DnsMatchAction.Allow, rules.Evaluate("safe.example.com"));
    Assert.Equal(
        DnsMatchAction.Block,
        rules.Evaluate("sub.blocked.example.com"));
  }

  [Fact]
  public void Evaluate_UserAllowOverridesUserBlock()
  {
    var rules = DnsRuleSet.Compile([
        new DnsDomainRule("example.com", DnsRuleAction.Block, DnsRuleSource.User),
            new DnsDomainRule("example.com", DnsRuleAction.Allow, DnsRuleSource.User),
        ]).RuleSet;

    Assert.Equal(DnsMatchAction.Allow, rules.Evaluate("example.com"));
  }
}
