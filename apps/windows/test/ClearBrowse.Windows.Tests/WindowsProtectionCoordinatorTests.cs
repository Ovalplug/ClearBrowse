namespace ClearBrowse.Windows.Tests;

public sealed class WindowsProtectionCoordinatorTests
{
  [Fact]
  public async Task StartAsync_RequiresExplicitDnsConsent()
  {
    var context = new TestContext();

    var result = await context.Coordinator.StartAsync(
        new StartProtectionRequest(10, "1.1.1.1", ConfirmDnsChange: false),
        CancellationToken.None);

    Assert.False(result.Succeeded, result.Code);
    Assert.Equal("CONSENT_REQUIRED", result.Code);
    Assert.Equal(0, context.Network.ApplyCalls);
    Assert.Null(context.Store.Record);
  }

  [Fact]
  public async Task StartAsync_LeavesDnsUntouchedWhenVpnIsActive()
  {
    var context = new TestContext();
    context.Network.VpnActive = true;

    var result = await context.Coordinator.StartAsync(
        ConfirmedRequest(),
        CancellationToken.None);

    Assert.False(result.Succeeded);
    Assert.Equal("VPN_ACTIVE", result.Code);
    Assert.Equal(0, context.Network.ApplyCalls);
    Assert.False(context.Resolver.Started);
    Assert.Null(context.Store.Record);
  }

  [Fact]
  public async Task StartAsync_JournalsOwnershipBeforeApplyingDns()
  {
    var context = new TestContext();
    context.Network.BeforeApply = () =>
        Assert.Equal(WindowsProtectionState.Starting, context.Store.Record?.State);

    var result = await context.Coordinator.StartAsync(
        ConfirmedRequest(),
        CancellationToken.None);

    Assert.True(result.Succeeded);
    Assert.Equal(WindowsProtectionState.Active, context.Store.Record?.State);
    Assert.Equal(2, context.Network.ApplyCalls);
    Assert.True(context.Resolver.Started);
  }

  [Fact]
  public async Task StartAsync_DoesNotOverwriteExistingOwnership()
  {
    var context = new TestContext();
    await context.Coordinator.StartAsync(ConfirmedRequest(), CancellationToken.None);
    context.Network.ApplyCallsAfterReset();

    var result = await context.Coordinator.StartAsync(
        ConfirmedRequest() with { AdapterIndex = 11 },
        CancellationToken.None);

    Assert.False(result.Succeeded);
    Assert.Equal("ALREADY_ACTIVE", result.Code);
    Assert.Equal(10, context.Store.Record?.AdapterIndex);
    Assert.Equal(0, context.Network.ApplyCalls);
  }

  [Fact]
  public async Task StartAsync_RestoresJournaledValuesAfterPartialFailure()
  {
    var context = new TestContext();
    context.Network.FailOnApplyCall = 2;

    var result = await context.Coordinator.StartAsync(
        ConfirmedRequest(),
        CancellationToken.None);

    Assert.False(result.Succeeded);
    Assert.Equal("START_FAILED", result.Code);
    Assert.Equal(1, context.Network.RestoreCalls);
    Assert.Null(context.Store.Record);
    Assert.False(context.Resolver.Started);
  }

  [Fact]
  public async Task StartAsync_KeepsOwnershipAndResolverWhenRollbackFails()
  {
    var context = new TestContext();
    context.Network.FailOnApplyCall = 2;
    context.Network.FailRestore = true;

    var result = await context.Coordinator.StartAsync(
        ConfirmedRequest(),
        CancellationToken.None);

    Assert.False(result.Succeeded);
    Assert.Equal("RESTORE_FAILED", result.Code);
    Assert.NotNull(context.Store.Record);
    Assert.True(context.Resolver.Started);
  }

  [Fact]
  public async Task StopAsync_RefusesExternalDnsDrift()
  {
    var context = new TestContext();
    await context.Coordinator.StartAsync(ConfirmedRequest(), CancellationToken.None);
    context.Network.SetCurrent(10, DnsAddressFamily.IPv4, ["9.9.9.9"]);

    var result = await context.Coordinator.StopAsync(CancellationToken.None);

    Assert.False(result.Succeeded);
    Assert.Equal("OWNERSHIP_CONFLICT", result.Code);
    Assert.Equal(0, context.Network.RestoreCalls);
    Assert.NotNull(context.Store.Record);
  }

  [Fact]
  public async Task StopAsync_KeepsResolverRunningWhenRestorationFails()
  {
    var context = new TestContext();
    await context.Coordinator.StartAsync(ConfirmedRequest(), CancellationToken.None);
    context.Network.FailRestore = true;

    var result = await context.Coordinator.StopAsync(CancellationToken.None);

    Assert.False(result.Succeeded);
    Assert.Equal("RESTORE_FAILED", result.Code);
    Assert.True(context.Resolver.Started);
    Assert.NotNull(context.Store.Record);
  }

  [Fact]
  public async Task StopAsync_RefusesReusedAdapterIndex()
  {
    var context = new TestContext();
    await context.Coordinator.StartAsync(ConfirmedRequest(), CancellationToken.None);
    context.Network.AdapterName = "Replacement Ethernet";

    var result = await context.Coordinator.StopAsync(CancellationToken.None);

    Assert.False(result.Succeeded);
    Assert.Equal("OWNERSHIP_CONFLICT", result.Code);
    Assert.Equal(0, context.Network.RestoreCalls);
    Assert.NotNull(context.Store.Record);
  }

  [Fact]
  public async Task StartAsync_ReportsAdminFailureWithoutMutation()
  {
    var context = new TestContext();
    context.Network.AccessDenied = true;

    var result = await context.Coordinator.StartAsync(
        ConfirmedRequest(),
        CancellationToken.None);

    Assert.False(result.Succeeded);
    Assert.Equal("ADMIN_REQUIRED", result.Code);
    Assert.Equal(0, context.Network.ApplyCalls);
    Assert.Null(context.Store.Record);
  }

  [Fact]
  public async Task RecoverAsync_ResumesPreviouslyOwnedResolver()
  {
    var context = new TestContext();
    var started = await context.Coordinator.StartAsync(ConfirmedRequest(), CancellationToken.None);
    Assert.True(started.Succeeded);
    context.Network.ApplyCallsAfterReset();
    context.Resolver.Started = false;

    var recovered = await context.Coordinator.RecoverAsync(CancellationToken.None);

    Assert.True(recovered.Succeeded);
    Assert.Equal("RECOVERED", recovered.Code);
    Assert.True(context.Resolver.Started);
    Assert.Equal(0, context.Network.ApplyCallsAfterReset());
  }

  [Fact]
  public async Task RecoverAsync_RestoresOwnedDnsIfVpnAppears()
  {
    var context = new TestContext();
    var started = await context.Coordinator.StartAsync(ConfirmedRequest(), CancellationToken.None);
    Assert.True(started.Succeeded);
    context.Network.VpnActive = true;

    var result = await context.Coordinator.RecoverAsync(CancellationToken.None);

    Assert.False(result.Succeeded, result.Code);
    Assert.Equal("VPN_ACTIVE", result.Code);
    Assert.Equal(1, context.Network.RestoreCalls);
    Assert.Null(context.Store.Record);
    Assert.False(context.Resolver.Started);
  }

  [Fact]
  public async Task StartAsync_RecoversExistingOwnershipBeforeVpnRefusal()
  {
    var context = new TestContext();
    await context.Coordinator.StartAsync(ConfirmedRequest(), CancellationToken.None);
    context.Network.VpnActive = true;

    var result = await context.Coordinator.StartAsync(
        ConfirmedRequest(),
        CancellationToken.None);

    Assert.False(result.Succeeded);
    Assert.Equal("VPN_ACTIVE", result.Code);
    Assert.Null(context.Store.Record);
    Assert.False(context.Resolver.Started);
  }

  [Fact]
  public async Task StopAsync_RestoresOnlyOwnedAdapterValues()
  {
    var context = new TestContext();
    await context.Coordinator.StartAsync(ConfirmedRequest(), CancellationToken.None);

    var result = await context.Coordinator.StopAsync(
        CancellationToken.None,
        uninstall: true);

    Assert.True(result.Succeeded);
    Assert.Equal(1, context.Network.RestoreCalls);
    Assert.Equal(["8.8.8.8"], context.Network.GetCurrent(10, DnsAddressFamily.IPv4));
    Assert.Equal(["2001:4860:4860::8888"], context.Network.GetCurrent(10, DnsAddressFamily.IPv6));
    Assert.Null(context.Store.Record);
  }

  [Fact]
  public async Task StopAsync_RestoresAutomaticDnsOrigin()
  {
    var context = new TestContext();
    context.Network.SetAutomatic(10, DnsAddressFamily.IPv4, ["10.0.0.2"]);

    await context.Coordinator.StartAsync(ConfirmedRequest(), CancellationToken.None);
    await context.Coordinator.StopAsync(CancellationToken.None);

    Assert.True(context.Network.IsAutomatic(10, DnsAddressFamily.IPv4));
    Assert.Empty(context.Network.GetCurrent(10, DnsAddressFamily.IPv4));
  }

  [Fact]
  public async Task RecoverAsync_RestoresDnsWhenResolverCannotRestart()
  {
    var context = new TestContext();
    await context.Coordinator.StartAsync(ConfirmedRequest(), CancellationToken.None);
    context.Resolver.Started = false;
    context.Resolver.FailStart = true;

    var result = await context.Coordinator.RecoverAsync(CancellationToken.None);

    Assert.False(result.Succeeded);
    Assert.Equal("RECOVERY_FAILED_RESTORED", result.Code);
    Assert.Equal(1, context.Network.RestoreCalls);
    Assert.Null(context.Store.Record);
    Assert.False(context.Resolver.Started);
  }

  private static StartProtectionRequest ConfirmedRequest()
  {
    return new StartProtectionRequest(10, "1.1.1.1", ConfirmDnsChange: true);
  }

  private sealed class TestContext
  {
    public TestContext()
    {
      Network = new FakeNetwork();
      Store = new MemoryStore();
      Resolver = new FakeResolver();
      Coordinator = new WindowsProtectionCoordinator(Network, Store, Resolver);
    }

    public FakeNetwork Network { get; }

    public MemoryStore Store { get; }

    public FakeResolver Resolver { get; }

    public WindowsProtectionCoordinator Coordinator { get; }
  }

  private sealed class FakeNetwork : INetworkAdapterController
  {
    private readonly Dictionary<DnsAddressFamily, DnsServerSnapshot> _dns = new()
    {
      [DnsAddressFamily.IPv4] = new(false, ["8.8.8.8"]),
      [DnsAddressFamily.IPv6] = new(false, ["2001:4860:4860::8888"]),
    };

    public bool VpnActive { get; set; }

    public int ApplyCalls { get; private set; }

    public int RestoreCalls { get; private set; }

    public int FailOnApplyCall { get; set; }

    public bool FailRestore { get; set; }

    public Action? BeforeApply { get; set; }

    public bool AccessDenied { get; set; }

    public string AdapterName { get; set; } = "Ethernet";

    public Task<bool> HasActiveVpnAsync(CancellationToken cancellationToken)
    {
      return Task.FromResult(VpnActive);
    }

    public Task<IReadOnlyList<NetworkAdapterSnapshot>> ListAdaptersAsync(
        CancellationToken cancellationToken)
    {
      if (AccessDenied)
      {
        throw new UnauthorizedAccessException("simulated non-admin access");
      }

      IReadOnlyList<NetworkAdapterSnapshot> adapters =
      [
        new NetworkAdapterSnapshot(
            10,
            AdapterName,
            "Test Ethernet Adapter",
            true,
            false,
            _dns.ToDictionary(pair => pair.Key, pair => pair.Value)),
      ];
      return Task.FromResult(adapters);
    }

    public Task ApplyDnsAsync(
        int adapterIndex,
        DnsAddressFamily family,
        IReadOnlyList<string> servers,
        CancellationToken cancellationToken)
    {
      BeforeApply?.Invoke();
      ApplyCalls++;
      if (ApplyCalls == FailOnApplyCall)
      {
        throw new IOException("simulated apply failure");
      }

      _dns[family] = new DnsServerSnapshot(false, servers.ToArray());
      return Task.CompletedTask;
    }

    public Task RestoreAdapterDnsAsync(
        int adapterIndex,
        IReadOnlyList<AdapterDnsState> previousState,
        CancellationToken cancellationToken)
    {
      RestoreCalls++;
      if (FailRestore)
      {
        throw new IOException("simulated restore failure");
      }

      foreach (var state in previousState)
      {
        _dns[state.Family] = new DnsServerSnapshot(
            state.PreviousWasAutomatic,
            state.PreviousServers.ToArray());
      }

      return Task.CompletedTask;
    }

    public void SetCurrent(
        int adapterIndex,
        DnsAddressFamily family,
        IReadOnlyList<string> servers)
    {
      _dns[family] = new DnsServerSnapshot(false, servers.ToArray());
    }

    public void SetAutomatic(
        int adapterIndex,
        DnsAddressFamily family,
        IReadOnlyList<string> effectiveServers)
    {
      _dns[family] = new DnsServerSnapshot(true, effectiveServers.ToArray());
    }

    public IReadOnlyList<string> GetCurrent(int adapterIndex, DnsAddressFamily family)
    {
      return _dns[family].Servers;
    }

    public bool IsAutomatic(int adapterIndex, DnsAddressFamily family)
    {
      return _dns[family].IsAutomatic;
    }

    public int ApplyCallsAfterReset()
    {
      var calls = ApplyCalls;
      ApplyCalls = 0;
      return calls;
    }
  }

  private sealed class MemoryStore : IOwnershipStore
  {
    public OwnershipRecord? Record { get; private set; }

    public Task<OwnershipRecord?> LoadAsync(CancellationToken cancellationToken)
    {
      return Task.FromResult(Record);
    }

    public Task SaveAsync(
        OwnershipRecord? record,
        CancellationToken cancellationToken)
    {
      Record = record;
      return Task.CompletedTask;
    }
  }

  private sealed class FakeResolver : IResolverHost
  {
    public bool Started { get; set; }

    public string? LastFailure { get; private set; }

    public bool FailStart { get; set; }

    public Task StartAsync(string upstreamAddress, CancellationToken cancellationToken)
    {
      if (FailStart)
      {
        throw new IOException("simulated resolver failure");
      }

      Started = true;
      return Task.CompletedTask;
    }

    public Task StopAsync(CancellationToken cancellationToken)
    {
      Started = false;
      return Task.CompletedTask;
    }
  }
}
