using ClearBrowse.Dns;
using System.Text;

namespace ClearBrowse.Windows;

public static class DnsRuleFile
{
  public static async Task<DnsRuleSet> LoadAsync(
      string path,
      CancellationToken cancellationToken)
  {
    if (!File.Exists(path))
    {
      return DnsRuleSet.Empty;
    }

    var info = new FileInfo(path);
    if (info.Length > 1_048_576)
    {
      throw new InvalidDataException("DNS rule file exceeds 1 MiB.");
    }

    var rules = new List<DnsDomainRule>();
    await using var stream = File.OpenRead(path);
    using var reader = new StreamReader(
        stream,
        Encoding.UTF8,
        detectEncodingFromByteOrderMarks: true,
        leaveOpen: false);
    var lineNumber = 0;
    string? line;
    while ((line = await reader.ReadLineAsync(cancellationToken).ConfigureAwait(false)) is not null)
    {
      lineNumber++;
      if (lineNumber > 10_000)
      {
        throw new InvalidDataException("DNS rule file exceeds 10,000 lines.");
      }

      line = line.Trim();
      if (line.Length == 0 || line.StartsWith('#'))
      {
        continue;
      }

      if (line.Length > 300)
      {
        throw new InvalidDataException($"DNS rule line {lineNumber} exceeds 300 characters.");
      }

      var fields = line.Split(' ', StringSplitOptions.RemoveEmptyEntries);
      if (fields.Length is < 2 or > 3
          || (fields[0] != "block" && fields[0] != "allow"))
      {
        throw new InvalidDataException(
            $"DNS rule line {lineNumber} must be 'block <domain>' or 'allow user <domain>'.");
      }

      var source = DnsRuleSource.List;
      var domain = fields[1];
      if (fields.Length == 3)
      {
        if (fields[1] != "user")
        {
          throw new InvalidDataException(
              $"DNS rule line {lineNumber} has an unknown source qualifier.");
        }

        source = DnsRuleSource.User;
        domain = fields[2];
      }

      rules.Add(new DnsDomainRule(
          domain,
          fields[0] == "block" ? DnsRuleAction.Block : DnsRuleAction.Allow,
          source));
    }

    var compilation = DnsRuleSet.Compile(rules);
    if (compilation.Diagnostics.Count > 0)
    {
      throw new InvalidDataException(
          $"DNS rule input was rejected: {compilation.Diagnostics[0].Message}");
    }

    return compilation.RuleSet;
  }
}
