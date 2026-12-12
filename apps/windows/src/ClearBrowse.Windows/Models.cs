using System.Text.Json.Serialization;

namespace ClearBrowse.Windows;

[JsonConverter(typeof(JsonStringEnumConverter))]
public enum WindowsProtectionState
{
  Inactive,
  Starting,
  Active,
  Degraded,
  BlockedByVpn,
  OwnershipConflict,
  Error,
}

[JsonConverter(typeof(JsonStringEnumConverter))]
public enum DnsAddressFamily
{
  IPv4,
  IPv6,
}

public sealed record AdapterDnsState(
    DnsAddressFamily Family,
    bool PreviousWasAutomatic,
    IReadOnlyList<string> PreviousServers,
    IReadOnlyList<string> AppliedServers);

public sealed record OwnershipRecord(
    int AdapterIndex,
    string AdapterName,
    string AdapterDescription,
    DateTimeOffset ConsentedAt,
    string UpstreamAddress,
    WindowsProtectionState State,
    string? Message,
    IReadOnlyList<AdapterDnsState> Families);

public sealed record WindowsStatus(
    WindowsProtectionState State,
    string Message,
    bool Consented,
    int? AdapterIndex,
    DateTimeOffset? ConsentedAt,
    bool VpnActive,
    string? ResolverFailure);

public sealed record NetworkAdapterSnapshot(
    int Index,
    string Name,
    string Description,
    bool IsUp,
    bool IsVpnCandidate,
    IReadOnlyDictionary<DnsAddressFamily, DnsServerSnapshot> DnsServers);

public sealed record DnsServerSnapshot(
    bool IsAutomatic,
    IReadOnlyList<string> Servers);

public sealed record StartProtectionRequest(
    int AdapterIndex,
    string UpstreamAddress,
    bool ConfirmDnsChange);

public sealed record OperationResult(
    bool Succeeded,
    string Code,
    string Message,
    WindowsStatus Status);

public sealed record PipeRequest(string Command, StartProtectionRequest? Start = null);

public sealed record PipeResponse<T>(bool Succeeded, string Code, string Message, T? Value);
