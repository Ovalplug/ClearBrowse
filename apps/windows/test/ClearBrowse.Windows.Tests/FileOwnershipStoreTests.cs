namespace ClearBrowse.Windows.Tests;

public sealed class FileOwnershipStoreTests
{
  [Fact]
  public async Task SaveAsync_ReplacesStateAtomically()
  {
    var directory = Path.Combine(Path.GetTempPath(), Guid.NewGuid().ToString("N"));
    var path = Path.Combine(directory, "ownership.json");
    var store = new FileOwnershipStore(path);
    var first = CreateRecord("1.1.1.1");
    var second = CreateRecord("9.9.9.9");

    await store.SaveAsync(first, CancellationToken.None);
    await store.SaveAsync(second, CancellationToken.None);
    var loaded = await store.LoadAsync(CancellationToken.None);

    Assert.Equal("9.9.9.9", loaded?.UpstreamAddress);
    Assert.True(File.Exists($"{path}.bak"));

    Directory.Delete(directory, recursive: true);
  }

  [Fact]
  public async Task LoadAsync_RejectsCorruptState()
  {
    var path = Path.GetTempFileName();
    try
    {
      await File.WriteAllTextAsync(path, "{not-json");
      var store = new FileOwnershipStore(path);

      await Assert.ThrowsAsync<InvalidDataException>(
          () => store.LoadAsync(CancellationToken.None));
    }
    finally
    {
      File.Delete(path);
    }
  }

  private static OwnershipRecord CreateRecord(string upstream)
  {
    return new OwnershipRecord(
        10,
        "Ethernet",
        "Test",
        new DateTimeOffset(2026, 1, 1, 0, 0, 0, TimeSpan.Zero),
        upstream,
        WindowsProtectionState.Active,
        "Active.",
        [
          new AdapterDnsState(
              DnsAddressFamily.IPv4,
              false,
              ["8.8.8.8"],
              ["127.0.0.1"]),
        ]);
  }
}
