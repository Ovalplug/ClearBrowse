using System.Net;

namespace ClearBrowse.Windows;

public sealed class WindowsProtectionCoordinator : IDisposable
{
  private readonly INetworkAdapterController _network;
  private readonly IOwnershipStore _store;
  private readonly IResolverHost _resolver;
  private readonly TimeProvider _timeProvider;
  private readonly SemaphoreSlim _gate = new(1, 1);
  private WindowsStatus _status = new(
      WindowsProtectionState.Inactive,
      "Device-wide DNS filtering is inactive.",
      false,
      null,
      null,
      false,
      null);

  public WindowsProtectionCoordinator(
      INetworkAdapterController network,
      IOwnershipStore store,
      IResolverHost resolver,
      TimeProvider? timeProvider = null)
  {
    _network = network;
    _store = store;
    _resolver = resolver;
    _timeProvider = timeProvider ?? TimeProvider.System;
  }

  public WindowsStatus Status => _status;

  public void Dispose()
  {
    _gate.Dispose();
  }

  public async Task<OperationResult> RecoverAsync(CancellationToken cancellationToken)
  {
    await _gate.WaitAsync(cancellationToken).ConfigureAwait(false);
    try
    {
      OwnershipRecord? record;
      try
      {
        record = await _store.LoadAsync(cancellationToken).ConfigureAwait(false);
      }
      catch (Exception exception) when (exception is IOException or InvalidDataException)
      {
        return SetError("STATE_INVALID", exception.Message);
      }

      if (record is null)
      {
        return Inactive("No active DNS ownership record.");
      }

      return await RecoverOwnedStateAsync(record, cancellationToken).ConfigureAwait(false);
    }
    finally
    {
      _gate.Release();
    }
  }

  public async Task<OperationResult> StartAsync(
      StartProtectionRequest request,
      CancellationToken cancellationToken)
  {
    ArgumentNullException.ThrowIfNull(request);
    if (!request.ConfirmDnsChange)
    {
      return SetError(
          "CONSENT_REQUIRED",
          "Explicit confirmation is required before ClearBrowse changes DNS settings.");
    }

    if (!IPAddress.TryParse(request.UpstreamAddress, out var upstream)
        || IPAddress.IsLoopback(upstream))
    {
      return SetError("UPSTREAM_INVALID", "Upstream must be a non-loopback IP address.");
    }

    await _gate.WaitAsync(cancellationToken).ConfigureAwait(false);
    try
    {
      var existing = await _store.LoadAsync(cancellationToken).ConfigureAwait(false);
      if (existing is not null)
      {
        var recovery = await RecoverOwnedStateAsync(existing, cancellationToken).ConfigureAwait(false);
        if (!recovery.Succeeded)
        {
          return recovery;
        }

        return Failure(
            "ALREADY_ACTIVE",
            "Previously consented DNS ownership is active. Disable it before selecting another adapter.");
      }

      if (await _network.HasActiveVpnAsync(cancellationToken).ConfigureAwait(false))
      {
        _status = new WindowsStatus(
            WindowsProtectionState.BlockedByVpn,
            "An active VPN was detected. No DNS settings were changed.",
            false,
            null,
            null,
            true,
            null);
        return Failure("VPN_ACTIVE", _status.Message);
      }

      var adapters = await _network.ListAdaptersAsync(cancellationToken).ConfigureAwait(false);
      var adapter = adapters.FirstOrDefault(item => item.Index == request.AdapterIndex);
      if (adapter is null || !adapter.IsUp)
      {
        return SetError("ADAPTER_UNAVAILABLE", "The selected network adapter is unavailable.");
      }

      if (adapter.IsVpnCandidate)
      {
        return SetError("ADAPTER_IS_VPN", "The selected adapter may be owned by a VPN.");
      }

      var families = adapter.DnsServers.Keys
          .OrderBy(family => family)
          .Select(family => new AdapterDnsState(
              family,
              adapter.DnsServers[family].IsAutomatic,
              adapter.DnsServers[family].IsAutomatic ? [] : adapter.DnsServers[family].Servers,
              LoopbackServers(family)))
          .ToArray();

      if (families.Length == 0)
      {
        return SetError("ADAPTER_DNS_UNKNOWN", "The selected adapter has no readable DNS families.");
      }

      var record = new OwnershipRecord(
          adapter.Index,
          adapter.Name,
          adapter.Description,
          _timeProvider.GetUtcNow(),
          request.UpstreamAddress,
          WindowsProtectionState.Starting,
          "Ownership was journaled before DNS changes.",
          families);
      await _store.SaveAsync(record, cancellationToken).ConfigureAwait(false);

      try
      {
        await _resolver.StartAsync(request.UpstreamAddress, cancellationToken).ConfigureAwait(false);
        foreach (var family in record.Families)
        {
          await _network.ApplyDnsAsync(
              record.AdapterIndex,
              family.Family,
              family.AppliedServers,
              cancellationToken).ConfigureAwait(false);
        }
      }
      catch (Exception exception)
      {
        var restored = await RestoreOwnedRecordAsync(record, cancellationToken).ConfigureAwait(false);
        if (!restored.Succeeded)
        {
          return restored;
        }

        await _store.SaveAsync(null, cancellationToken).ConfigureAwait(false);
        await SafeStopResolverAsync(cancellationToken).ConfigureAwait(false);
        return SetError("START_FAILED", $"DNS start failed safely: {exception.Message}");
      }

      record = record with
      {
        State = WindowsProtectionState.Active,
        Message = "DNS settings are owned by ClearBrowse.",
      };
      await _store.SaveAsync(record, cancellationToken).ConfigureAwait(false);
      _status = StatusFromRecord(record, vpnActive: false);
      return Success("STARTED", "Standalone DNS filtering is active.");
    }
    catch (Exception exception) when (
        exception is IOException
        or InvalidDataException
        or UnauthorizedAccessException)
    {
      return SetError("ADMIN_REQUIRED", $"Windows network access failed: {exception.Message}");
    }
    finally
    {
      _gate.Release();
    }
  }

  public async Task<OperationResult> StopAsync(
      CancellationToken cancellationToken,
      bool uninstall = false)
  {
    await _gate.WaitAsync(cancellationToken).ConfigureAwait(false);
    try
    {
      var record = await _store.LoadAsync(cancellationToken).ConfigureAwait(false);
      if (record is null)
      {
        await SafeStopResolverAsync(cancellationToken).ConfigureAwait(false);
        return Inactive("No ClearBrowse-owned DNS settings were present.");
      }

      var restore = await RestoreOwnedRecordAsync(record, cancellationToken).ConfigureAwait(false);
      if (!restore.Succeeded)
      {
        return restore;
      }

      await SafeStopResolverAsync(cancellationToken).ConfigureAwait(false);
      await _store.SaveAsync(null, cancellationToken).ConfigureAwait(false);
      var message = uninstall
          ? "ClearBrowse DNS settings were restored for uninstall."
          : "ClearBrowse DNS settings were restored.";
      return Inactive(message);
    }
    catch (Exception exception) when (
        exception is IOException
        or InvalidDataException
        or UnauthorizedAccessException)
    {
      return SetError("ADMIN_REQUIRED", $"Windows network access failed: {exception.Message}");
    }
    finally
    {
      _gate.Release();
    }
  }

  public async Task<OperationResult> RefreshStatusAsync(CancellationToken cancellationToken)
  {
    await _gate.WaitAsync(cancellationToken).ConfigureAwait(false);
    try
    {
      var vpnActive = await _network.HasActiveVpnAsync(cancellationToken).ConfigureAwait(false);
      var record = await _store.LoadAsync(cancellationToken).ConfigureAwait(false);
      if (record is null)
      {
        _status = new WindowsStatus(
            vpnActive ? WindowsProtectionState.BlockedByVpn : WindowsProtectionState.Inactive,
            vpnActive
                ? "An active VPN was detected. Standalone DNS is not running."
                : "Device-wide DNS filtering is inactive.",
            false,
            null,
            null,
            vpnActive,
            _resolver.LastFailure);
        return Success("STATUS", _status.Message);
      }

      var conflict = await FindConflictAsync(record, cancellationToken).ConfigureAwait(false);
      if (conflict is not null)
      {
        _status = new WindowsStatus(
            WindowsProtectionState.OwnershipConflict,
            conflict,
            true,
            record.AdapterIndex,
            record.ConsentedAt,
            vpnActive,
            _resolver.LastFailure);
        return Failure("OWNERSHIP_CONFLICT", conflict);
      }

      if (vpnActive)
      {
        var restored = await RestoreOwnedRecordAsync(record, cancellationToken).ConfigureAwait(false);
        if (!restored.Succeeded)
        {
          return restored;
        }

        await SafeStopResolverAsync(cancellationToken).ConfigureAwait(false);
        await _store.SaveAsync(null, cancellationToken).ConfigureAwait(false);
        _status = new WindowsStatus(
            WindowsProtectionState.BlockedByVpn,
            "An active VPN was detected. ClearBrowse restored its owned DNS changes and stopped.",
            false,
            null,
            null,
            true,
            _resolver.LastFailure);
        return Failure("VPN_ACTIVE", _status.Message);
      }

      _status = StatusFromRecord(record with
      {
        State = _resolver.LastFailure is null
            ? WindowsProtectionState.Active
            : WindowsProtectionState.Degraded,
        Message = _resolver.LastFailure is null
            ? "DNS settings are owned by ClearBrowse."
            : "The DNS resolver reported a failure.",
      }, false);
      return Success("STATUS", _status.Message);
    }
    catch (Exception exception) when (
        exception is IOException
        or InvalidDataException
        or UnauthorizedAccessException)
    {
      return SetError("STATUS_UNAVAILABLE", exception.Message);
    }
    finally
    {
      _gate.Release();
    }
  }

  public Task<OperationResult> StatusAsync(CancellationToken cancellationToken)
  {
    cancellationToken.ThrowIfCancellationRequested();
    return Task.FromResult(Success("STATUS", _status.Message));
  }

  private async Task<OperationResult> RecoverOwnedStateAsync(
      OwnershipRecord record,
      CancellationToken cancellationToken)
  {
    var conflict = await FindConflictAsync(record, cancellationToken).ConfigureAwait(false);
    if (conflict is not null)
    {
      _status = new WindowsStatus(
          WindowsProtectionState.OwnershipConflict,
          conflict,
          true,
          record.AdapterIndex,
          record.ConsentedAt,
          await _network.HasActiveVpnAsync(cancellationToken).ConfigureAwait(false),
          _resolver.LastFailure);
      return Failure("OWNERSHIP_CONFLICT", conflict);
    }

    if (await _network.HasActiveVpnAsync(cancellationToken).ConfigureAwait(false))
    {
      var restored = await RestoreOwnedRecordAsync(record, cancellationToken).ConfigureAwait(false);
      if (!restored.Succeeded)
      {
        return restored;
      }

      await SafeStopResolverAsync(cancellationToken).ConfigureAwait(false);
      await _store.SaveAsync(null, cancellationToken).ConfigureAwait(false);
      _status = new WindowsStatus(
          WindowsProtectionState.BlockedByVpn,
          "An active VPN was detected. Prior DNS settings were restored.",
          false,
          null,
          null,
          true,
          null);
      return Failure("VPN_ACTIVE", _status.Message);
    }

    try
    {
      await _resolver.StartAsync(record.UpstreamAddress, cancellationToken).ConfigureAwait(false);
      await _store.SaveAsync(record with
      {
        State = WindowsProtectionState.Active,
        Message = "Recovered the previously consented DNS ownership.",
      }, cancellationToken).ConfigureAwait(false);
      _status = StatusFromRecord(record, false);
      return Success("RECOVERED", "The previously consented DNS ownership was recovered.");
    }
    catch (Exception exception)
    {
      var restored = await RestoreOwnedRecordAsync(record, cancellationToken).ConfigureAwait(false);
      if (restored.Succeeded)
      {
        await _store.SaveAsync(null, cancellationToken).ConfigureAwait(false);
      }

      return restored.Succeeded
          ? SetError("RECOVERY_FAILED_RESTORED", exception.Message)
          : restored;
    }
  }

  private async Task<string?> FindConflictAsync(
      OwnershipRecord record,
      CancellationToken cancellationToken)
  {
    var adapters = await _network.ListAdaptersAsync(cancellationToken).ConfigureAwait(false);
    var adapter = adapters.FirstOrDefault(item => item.Index == record.AdapterIndex);
    if (adapter is null)
    {
      return $"Adapter {record.AdapterIndex} no longer exists. DNS settings were not overwritten.";
    }

    if (!string.Equals(adapter.Name, record.AdapterName, StringComparison.Ordinal)
        || !string.Equals(
            adapter.Description,
            record.AdapterDescription,
            StringComparison.Ordinal))
    {
      return $"Adapter {record.AdapterIndex} changed identity. DNS settings were not overwritten.";
    }

    foreach (var family in record.Families)
    {
      if (!adapter.DnsServers.TryGetValue(family.Family, out var current)
          || !ServersEqual(current.Servers, family.AppliedServers))
      {
        return $"Adapter {record.AdapterIndex} DNS changed outside ClearBrowse. Ownership was not overwritten.";
      }
    }

    return null;
  }

  private async Task<OperationResult> RestoreOwnedRecordAsync(
      OwnershipRecord record,
      CancellationToken cancellationToken)
  {
    var conflict = await FindConflictAsync(record, cancellationToken).ConfigureAwait(false);
    if (conflict is not null && record.State != WindowsProtectionState.Starting)
    {
      _status = new WindowsStatus(
          WindowsProtectionState.OwnershipConflict,
          conflict,
          true,
          record.AdapterIndex,
          record.ConsentedAt,
          false,
          _resolver.LastFailure);
      return Failure("OWNERSHIP_CONFLICT", conflict);
    }

    try
    {
      var adapters = await _network.ListAdaptersAsync(cancellationToken).ConfigureAwait(false);
      var adapter = adapters.FirstOrDefault(item => item.Index == record.AdapterIndex);
      if (adapter is null)
      {
        return SetError(
            "OWNERSHIP_CONFLICT",
            $"Adapter {record.AdapterIndex} no longer exists. DNS was not overwritten.");
      }

      foreach (var family in record.Families)
      {
        if (!adapter.DnsServers.TryGetValue(family.Family, out var current))
        {
          return SetError(
              "OWNERSHIP_CONFLICT",
              $"Adapter {record.AdapterIndex} no longer exposes {family.Family} DNS state.");
        }

        if (record.State == WindowsProtectionState.Starting)
        {
          var isApplied = ServersEqual(current.Servers, family.AppliedServers);
          var isPrevious = family.PreviousWasAutomatic
              ? current.IsAutomatic
              : ServersEqual(current.Servers, family.PreviousServers);
          if (!isApplied && !isPrevious)
          {
            return SetError(
                "OWNERSHIP_CONFLICT",
                $"Adapter {record.AdapterIndex} {family.Family} DNS changed before restoration.");
          }
        }
        else if (!ServersEqual(current.Servers, family.AppliedServers))
        {
          return SetError(
              "OWNERSHIP_CONFLICT",
              $"Adapter {record.AdapterIndex} DNS changed before restoration.");
        }
      }

      await _network.RestoreAdapterDnsAsync(
          record.AdapterIndex,
          record.Families,
          cancellationToken).ConfigureAwait(false);
      return Success("RESTORED", "ClearBrowse-owned DNS settings were restored.");
    }
    catch (Exception exception)
    {
      return SetError("RESTORE_FAILED", $"DNS restoration failed: {exception.Message}");
    }
  }

  private async Task SafeStopResolverAsync(CancellationToken cancellationToken)
  {
    try
    {
      await _resolver.StopAsync(cancellationToken).ConfigureAwait(false);
    }
    catch (Exception)
    {
      _status = _status with
      {
        State = WindowsProtectionState.Degraded,
        Message = "Resolver stop failed. DNS ownership must be reviewed before restart.",
        ResolverFailure = _resolver.LastFailure,
      };
    }
  }

  private OperationResult Success(string code, string message)
  {
    return new OperationResult(true, code, message, _status);
  }

  private OperationResult Failure(string code, string message)
  {
    return new OperationResult(false, code, message, _status);
  }

  private OperationResult SetError(string code, string message)
  {
    _status = _status with
    {
      State = WindowsProtectionState.Error,
      Message = message,
      ResolverFailure = _resolver.LastFailure,
    };
    return Failure(code, message);
  }

  private OperationResult Inactive(string message)
  {
    _status = new WindowsStatus(
        WindowsProtectionState.Inactive,
        message,
        false,
        null,
        null,
        false,
        _resolver.LastFailure);
    return Success("INACTIVE", message);
  }

  private static WindowsStatus StatusFromRecord(OwnershipRecord record, bool vpnActive)
  {
    return new WindowsStatus(
        record.State,
        record.Message ?? "Device-wide DNS filtering is active.",
        true,
        record.AdapterIndex,
        record.ConsentedAt,
        vpnActive,
        null);
  }

  private static bool ServersEqual(
      IReadOnlyList<string> first,
      IReadOnlyList<string> second)
  {
    return first.Order(StringComparer.Ordinal).SequenceEqual(
        second.Order(StringComparer.Ordinal),
        StringComparer.Ordinal);
  }

  private static IReadOnlyList<string> LoopbackServers(DnsAddressFamily family)
  {
    return family == DnsAddressFamily.IPv4
        ? [IPAddress.Loopback.ToString()]
        : [IPAddress.IPv6Loopback.ToString()];
  }
}
