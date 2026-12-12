using System.Diagnostics;
using System.Net;
using System.Text.Json;

namespace ClearBrowse.Windows.Service;

public sealed class PowerShellNetworkAdapterController : INetworkAdapterController
{
  private const string WindowsPowerShell = "powershell.exe";

  public async Task<bool> HasActiveVpnAsync(CancellationToken cancellationToken)
  {
    const string script = """
      $ErrorActionPreference = 'Stop'
      $connected = @(
        Get-VpnConnection -ErrorAction SilentlyContinue
        Get-VpnConnection -AllUserConnection -ErrorAction SilentlyContinue
      ) | Where-Object { $_.ConnectionStatus -eq 'Connected' }
      $vpnAdapter = Get-NetAdapter -IncludeHidden -ErrorAction SilentlyContinue |
        Where-Object {
          $_.Status -eq 'Up' -and
          ($_.InterfaceDescription -match 'VPN|TAP|TUN|WireGuard|Wintun|Proton')
        }
      if (@($connected).Count -gt 0 -or @($vpnAdapter).Count -gt 0) {
        'true'
      } else {
        'false'
      }
      """;
    var output = await RunAsync(script, cancellationToken).ConfigureAwait(false);
    return bool.Parse(output.Trim());
  }

  public async Task<IReadOnlyList<NetworkAdapterSnapshot>> ListAdaptersAsync(
      CancellationToken cancellationToken)
  {
    const string script = """
      $ErrorActionPreference = 'Stop'
      function Get-IsAutomaticDns([string]$guid, [string]$key) {
        $path = "HKLM:\\SYSTEM\\CurrentControlSet\\Services\\$key\\Parameters\\Interfaces\\$guid"
        $item = Get-ItemProperty -Path $path -Name NameServer -ErrorAction SilentlyContinue
        return [string]::IsNullOrWhiteSpace([string]$item.NameServer)
      }
      @(
        Get-NetAdapter -IncludeHidden |
          Where-Object { $_.Status -eq 'Up' -or $_.Status -eq 'Disconnected' } |
          ForEach-Object {
            $adapter = $_
            $ipv4 = @(Get-DnsClientServerAddress -InterfaceIndex $adapter.ifIndex -AddressFamily IPv4 -ErrorAction SilentlyContinue)
            $ipv6 = @(Get-DnsClientServerAddress -InterfaceIndex $adapter.ifIndex -AddressFamily IPv6 -ErrorAction SilentlyContinue)
            $guid = [string]$adapter.InterfaceGuid
            [pscustomobject]@{
              Index = [int]$adapter.ifIndex
              Name = [string]$adapter.Name
              Description = [string]$adapter.InterfaceDescription
              IsUp = $adapter.Status -eq 'Up'
              IsVpnCandidate = ($adapter.InterfaceDescription -match 'VPN|TAP|TUN|WireGuard|Wintun|Proton')
              Dns4 = @{
                IsAutomatic = Get-IsAutomaticDns $guid 'Tcpip'
                Servers = @($ipv4 | ForEach-Object { $_.ServerAddresses } | Where-Object { $_ })
              }
              Dns6 = @{
                IsAutomatic = Get-IsAutomaticDns $guid 'Tcpip6'
                Servers = @($ipv6 | ForEach-Object { $_.ServerAddresses } | Where-Object { $_ })
              }
            }
          }
      ) | ConvertTo-Json -Compress -Depth 5
      """;
    var output = await RunAsync(script, cancellationToken).ConfigureAwait(false);
    if (string.IsNullOrWhiteSpace(output))
    {
      return [];
    }

    using var document = JsonDocument.Parse(output);
    var rows = document.RootElement.ValueKind == JsonValueKind.Array
        ? document.RootElement.EnumerateArray()
        : EnumerateSingle(document.RootElement);

    var adapters = new List<NetworkAdapterSnapshot>();
    foreach (var row in rows)
    {
      var dns = new Dictionary<DnsAddressFamily, DnsServerSnapshot>
      {
        [DnsAddressFamily.IPv4] = ReadDnsSnapshot(row, "Dns4"),
        [DnsAddressFamily.IPv6] = ReadDnsSnapshot(row, "Dns6"),
      };
      adapters.Add(new NetworkAdapterSnapshot(
          row.GetProperty("Index").GetInt32(),
          row.GetProperty("Name").GetString() ?? string.Empty,
          row.GetProperty("Description").GetString() ?? string.Empty,
          row.GetProperty("IsUp").GetBoolean(),
          row.GetProperty("IsVpnCandidate").GetBoolean(),
          dns));
    }

    return adapters;
  }

  public Task ApplyDnsAsync(
      int adapterIndex,
      DnsAddressFamily family,
      IReadOnlyList<string> servers,
      CancellationToken cancellationToken)
  {
    ValidateAdapterIndex(adapterIndex);
    var addresses = QuoteAddresses(servers, family);
    var script = $$"""
      $ErrorActionPreference = 'Stop'
      Set-DnsClientServerAddress -InterfaceIndex {{adapterIndex}} -ServerAddresses {{addresses}}
      """;
    return RunAsync(script, cancellationToken);
  }

  public async Task RestoreAdapterDnsAsync(
      int adapterIndex,
      IReadOnlyList<AdapterDnsState> previousState,
      CancellationToken cancellationToken)
  {
    ValidateAdapterIndex(adapterIndex);
    if (previousState.Any(state => state.PreviousWasAutomatic))
    {
      var reset = $"""
        $ErrorActionPreference = 'Stop'
        Set-DnsClientServerAddress -InterfaceIndex {adapterIndex} -ResetServerAddresses
        """;
      await RunAsync(reset, cancellationToken).ConfigureAwait(false);
    }

    foreach (var state in previousState.Where(state => !state.PreviousWasAutomatic))
    {
      var script = $"""
      $ErrorActionPreference = 'Stop'
      Set-DnsClientServerAddress -InterfaceIndex {adapterIndex} -ServerAddresses {QuoteAddresses(state.PreviousServers, state.Family)}
      """;
      await RunAsync(script, cancellationToken).ConfigureAwait(false);
    }
  }

  private static async Task<string> RunAsync(
      string script,
      CancellationToken cancellationToken)
  {
    if (!OperatingSystem.IsWindows())
    {
      throw new PlatformNotSupportedException("Windows network control requires Windows.");
    }

    var start = new ProcessStartInfo
    {
      FileName = WindowsPowerShell,
      UseShellExecute = false,
      RedirectStandardOutput = true,
      RedirectStandardError = true,
      CreateNoWindow = true,
    };
    start.ArgumentList.Add("-NoLogo");
    start.ArgumentList.Add("-NoProfile");
    start.ArgumentList.Add("-NonInteractive");
    start.ArgumentList.Add("-EncodedCommand");
    start.ArgumentList.Add(Convert.ToBase64String(
        System.Text.Encoding.Unicode.GetBytes(script)));

    using var process = Process.Start(start)
        ?? throw new InvalidOperationException("Could not start Windows PowerShell.");
    var standardOutput = process.StandardOutput.ReadToEndAsync(cancellationToken);
    var standardError = process.StandardError.ReadToEndAsync(cancellationToken);
    await process.WaitForExitAsync(cancellationToken).ConfigureAwait(false);
    var error = await standardError.ConfigureAwait(false);
    if (process.ExitCode != 0)
    {
      throw new IOException(
          $"Windows network command failed with exit code {process.ExitCode}: {error.Trim()}");
    }

    return await standardOutput.ConfigureAwait(false);
  }

  private static string QuoteAddresses(
      IReadOnlyList<string> servers,
      DnsAddressFamily family)
  {
    if (servers.Count == 0)
    {
      throw new ArgumentException("At least one DNS server is required.", nameof(servers));
    }

    var quoted = servers.Select(server =>
    {
      if (!IPAddress.TryParse(server, out var address)
          || (family == DnsAddressFamily.IPv4 && address.AddressFamily != System.Net.Sockets.AddressFamily.InterNetwork)
          || (family == DnsAddressFamily.IPv6 && address.AddressFamily != System.Net.Sockets.AddressFamily.InterNetworkV6))
      {
        throw new ArgumentException($"Invalid {family} DNS server address.", nameof(servers));
      }

      return $"'{address}'";
    });
    return $"@({string.Join(',', quoted)})";
  }

  private static void ValidateAdapterIndex(int adapterIndex)
  {
    ArgumentOutOfRangeException.ThrowIfLessThan(adapterIndex, 1);
  }

  private static IEnumerable<JsonElement> EnumerateSingle(JsonElement element)
  {
    yield return element;
  }

  private static DnsServerSnapshot ReadDnsSnapshot(JsonElement row, string property)
  {
    if (!row.TryGetProperty(property, out var value)
        || value.ValueKind is JsonValueKind.Null or JsonValueKind.Undefined)
    {
      return new DnsServerSnapshot(true, []);
    }

    var isAutomatic = value.GetProperty("IsAutomatic").GetBoolean();
    var servers = value.GetProperty("Servers");
    if (servers.ValueKind is JsonValueKind.Null or JsonValueKind.Undefined)
    {
      return new DnsServerSnapshot(isAutomatic, []);
    }

    var values = servers.ValueKind == JsonValueKind.String
        ? [servers.GetString()!]
        : servers.EnumerateArray()
            .Where(item => item.ValueKind == JsonValueKind.String)
            .Select(item => item.GetString()!)
            .ToArray();
    return new DnsServerSnapshot(isAutomatic, values);
  }
}
