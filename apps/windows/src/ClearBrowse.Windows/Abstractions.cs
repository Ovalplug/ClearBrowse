namespace ClearBrowse.Windows;

public interface INetworkAdapterController
{
  Task<bool> HasActiveVpnAsync(CancellationToken cancellationToken);

  Task<IReadOnlyList<NetworkAdapterSnapshot>> ListAdaptersAsync(
      CancellationToken cancellationToken);

  Task ApplyDnsAsync(
      int adapterIndex,
      DnsAddressFamily family,
      IReadOnlyList<string> servers,
      CancellationToken cancellationToken);

  Task RestoreAdapterDnsAsync(
      int adapterIndex,
      IReadOnlyList<AdapterDnsState> previousState,
      CancellationToken cancellationToken);
}

public interface IOwnershipStore
{
  Task<OwnershipRecord?> LoadAsync(CancellationToken cancellationToken);

  Task SaveAsync(OwnershipRecord? record, CancellationToken cancellationToken);
}

public interface IResolverHost
{
  string? LastFailure { get; }

  Task StartAsync(string upstreamAddress, CancellationToken cancellationToken);

  Task StopAsync(CancellationToken cancellationToken);
}
