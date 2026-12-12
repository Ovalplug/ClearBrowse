namespace ClearBrowse.Windows.Tests;

public sealed class DnsRuleFileTests
{
  [Fact]
  public async Task LoadAsync_CompilesBoundedDomainRules()
  {
    var path = Path.GetTempFileName();
    try
    {
      await File.WriteAllLinesAsync(path, [
        "# local DNS rules",
        "block ads.example",
        "allow user safe.ads.example",
      ]);

      var rules = await DnsRuleFile.LoadAsync(path, CancellationToken.None);

      Assert.Equal(ClearBrowse.Dns.DnsMatchAction.Block, rules.Evaluate("sub.ads.example"));
      Assert.Equal(ClearBrowse.Dns.DnsMatchAction.Allow, rules.Evaluate("safe.ads.example"));
    }
    finally
    {
      File.Delete(path);
    }
  }

  [Fact]
  public async Task LoadAsync_RejectsBrowserOnlyInput()
  {
    var path = Path.GetTempFileName();
    try
    {
      await File.WriteAllTextAsync(path, "block https://example.test/path");

      await Assert.ThrowsAsync<InvalidDataException>(
          () => DnsRuleFile.LoadAsync(path, CancellationToken.None));
    }
    finally
    {
      File.Delete(path);
    }
  }
}
