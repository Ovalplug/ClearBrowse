using System.Text.Json;
using ClearBrowse.Windows;

return await RunAsync(args);

static async Task<int> RunAsync(string[] args)
{
  if (args.Length == 0 || args[0] is "help" or "--help" or "-h")
  {
    PrintHelp();
    return 0;
  }

  using var cancellation = new CancellationTokenSource();
  try
  {
    switch (args[0])
    {
      case "status":
        return await StatusAsync(cancellation.Token);
      case "adapters":
        return await AdaptersAsync(cancellation.Token);
      case "enable":
        return await EnableAsync(args, cancellation.Token);
      case "disable":
        return await CommandAsync(new PipeRequest("disable"), cancellation.Token);
      case "uninstall":
        return await CommandAsync(new PipeRequest("uninstall"), cancellation.Token);
      default:
        Console.Error.WriteLine($"Unknown command: {args[0]}");
        PrintHelp();
        return 2;
    }
  }
  catch (Exception exception) when (
      exception is IOException
      or InvalidDataException
      or ArgumentException
      or JsonException)
  {
    Console.Error.WriteLine(exception.Message);
    return 1;
  }
}

static async Task<int> StatusAsync(CancellationToken cancellationToken)
{
  var response = await LocalPipeClient.CallAsync<WindowsStatus>(
      new PipeRequest("status"),
      cancellationToken);
  PrintJson(response);
  return response.Succeeded ? 0 : 1;
}

static async Task<int> AdaptersAsync(CancellationToken cancellationToken)
{
  var response = await LocalPipeClient.CallAsync<IReadOnlyList<NetworkAdapterSnapshot>>(
      new PipeRequest("adapters"),
      cancellationToken);
  PrintJson(response);
  return response.Succeeded ? 0 : 1;
}

static async Task<int> EnableAsync(
    string[] args,
    CancellationToken cancellationToken)
{
  var adapterText = Option(args, "--adapter");
  var upstream = Option(args, "--upstream");
  var confirmed = args.Contains("--confirm-dns-change", StringComparer.Ordinal);
  if (!int.TryParse(adapterText, out var adapter) || adapter < 1)
  {
    throw new ArgumentException("enable requires --adapter <positive-interface-index>.");
  }

  if (string.IsNullOrWhiteSpace(upstream))
  {
    throw new ArgumentException("enable requires --upstream <non-loopback-IP-address>.");
  }

  return await CommandAsync(
      new PipeRequest(
          "enable",
          new StartProtectionRequest(adapter, upstream, confirmed)),
      cancellationToken);
}

static async Task<int> CommandAsync(
    PipeRequest request,
    CancellationToken cancellationToken)
{
  var response = await LocalPipeClient.CallAsync<WindowsStatus>(request, cancellationToken);
  PrintJson(response);
  return response.Succeeded ? 0 : 1;
}

static string? Option(string[] args, string name)
{
  var index = Array.IndexOf(args, name);
  return index >= 0 && index + 1 < args.Length ? args[index + 1] : null;
}

static void PrintJson<T>(PipeResponse<T> response)
{
  Console.WriteLine(JsonSerializer.Serialize(response, CliJson.Options));
}

static void PrintHelp()
{
  Console.WriteLine("""
    ClearBrowse Windows DNS status and control

    clearbrowse-windows adapters
    clearbrowse-windows status
    clearbrowse-windows enable --adapter <index> --upstream <ip> --confirm-dns-change
    clearbrowse-windows disable
    clearbrowse-windows uninstall
    """);
}

static class CliJson
{
  public static JsonSerializerOptions Options { get; } = new()
  {
    WriteIndented = true,
  };
}
