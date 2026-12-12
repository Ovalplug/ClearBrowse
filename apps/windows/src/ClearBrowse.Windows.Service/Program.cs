using ClearBrowse.Windows;
using ClearBrowse.Windows.Service;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Hosting;

var dataDirectory = Path.Combine(
    Environment.GetFolderPath(Environment.SpecialFolder.CommonApplicationData),
    "ClearBrowse");
var ownershipPath = Path.Combine(dataDirectory, "windows-dns-ownership.json");
var rulePath = Path.Combine(dataDirectory, "dns-rules.txt");

var builder = Host.CreateApplicationBuilder(args);
builder.Services.AddWindowsService(options =>
{
  options.ServiceName = "ClearBrowse DNS";
});
builder.Services.AddSingleton<INetworkAdapterController, PowerShellNetworkAdapterController>();
builder.Services.AddSingleton<IOwnershipStore>(new FileOwnershipStore(ownershipPath));
builder.Services.AddSingleton<IResolverHost>(new DnsResolverHost(rulePath));
builder.Services.AddSingleton<WindowsProtectionCoordinator>();
builder.Services.AddHostedService<WindowsProtectionService>();

using var host = builder.Build();
await host.RunAsync();
