using System.IO.Pipes;
using System.Text;
using System.Text.Json;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging;

namespace ClearBrowse.Windows.Service;

public sealed class WindowsProtectionService : BackgroundService
{
  private static readonly Action<ILogger, string, Exception?> RecoveryWarning =
      LoggerMessage.Define<string>(
          LogLevel.Warning,
          new EventId(1001, "DnsRecoveryWarning"),
          "Windows DNS recovery did not activate protection: {Code}");

  private static readonly Action<ILogger, string, string, Exception?> RestoreCritical =
      LoggerMessage.Define<string, string>(
          LogLevel.Critical,
          new EventId(1002, "DnsRestoreCritical"),
          "Windows DNS service stopped without completing restoration: {Code}. {Message}");

  private static readonly Action<ILogger, string, Exception?> ResolverCritical =
      LoggerMessage.Define<string>(
          LogLevel.Critical,
          new EventId(1003, "ResolverRestoreCritical"),
          "Resolver failure could not be restored safely: {Code}");

  private static readonly Action<ILogger, Exception?> MalformedRequestWarning =
      LoggerMessage.Define(
          LogLevel.Warning,
          new EventId(1004, "MalformedLocalRequest"),
          "Rejected malformed local service request.");

  private readonly WindowsProtectionCoordinator _coordinator;
  private readonly INetworkAdapterController _network;
  private readonly ILogger<WindowsProtectionService> _logger;

  public WindowsProtectionService(
      WindowsProtectionCoordinator coordinator,
      INetworkAdapterController network,
      ILogger<WindowsProtectionService> logger)
  {
    _coordinator = coordinator;
    _network = network;
    _logger = logger;
  }

  protected override async Task ExecuteAsync(CancellationToken stoppingToken)
  {
    var recovery = await _coordinator.RecoverAsync(stoppingToken).ConfigureAwait(false);
    if (!recovery.Succeeded)
    {
      RecoveryWarning(_logger, recovery.Code, null);
    }

    var monitor = MonitorResolverAsync(stoppingToken);
    var pipe = ServePipeAsync(stoppingToken);
    await Task.WhenAll(monitor, pipe).ConfigureAwait(false);
  }

  public override async Task StopAsync(CancellationToken cancellationToken)
  {
    OperationResult result;
    var attempts = 0;
    do
    {
      result = await _coordinator.StopAsync(cancellationToken).ConfigureAwait(false);
      attempts++;
      if (result.Succeeded || result.Code != "RESTORE_FAILED")
      {
        break;
      }

      await Task.Delay(TimeSpan.FromMilliseconds(500), cancellationToken).ConfigureAwait(false);
    }
    while (attempts < 3);

    if (!result.Succeeded)
    {
      RestoreCritical(_logger, result.Code, result.Message, null);
    }

    await base.StopAsync(cancellationToken).ConfigureAwait(false);
  }

  private async Task MonitorResolverAsync(CancellationToken cancellationToken)
  {
    using var timer = new PeriodicTimer(TimeSpan.FromSeconds(2));
    while (await timer.WaitForNextTickAsync(cancellationToken).ConfigureAwait(false))
    {
      var result = await _coordinator.RefreshStatusAsync(cancellationToken).ConfigureAwait(false);
      if (result.Status.ResolverFailure is not null)
      {
        var stop = await _coordinator.StopAsync(cancellationToken).ConfigureAwait(false);
        if (!stop.Succeeded)
        {
          ResolverCritical(_logger, stop.Code, null);
        }
      }
    }
  }

  private async Task ServePipeAsync(CancellationToken cancellationToken)
  {
    while (!cancellationToken.IsCancellationRequested)
    {
      await using var server = new NamedPipeServerStream(
          LocalPipeClient.PipeName,
          PipeDirection.InOut,
          1,
          PipeTransmissionMode.Byte,
          PipeOptions.Asynchronous);
      try
      {
        await server.WaitForConnectionAsync(cancellationToken).ConfigureAwait(false);
        await HandleRequestAsync(server, cancellationToken).ConfigureAwait(false);
      }
      catch (OperationCanceledException) when (cancellationToken.IsCancellationRequested)
      {
        return;
      }
      catch (IOException)
      {
        continue;
      }
      catch (JsonException exception)
      {
        MalformedRequestWarning(_logger, exception);
        continue;
      }
    }
  }

  private async Task HandleRequestAsync(
      NamedPipeServerStream server,
      CancellationToken cancellationToken)
  {
    var lengthBytes = new byte[4];
    await server.ReadExactlyAsync(lengthBytes, cancellationToken).ConfigureAwait(false);
    var length = BitConverter.ToInt32(lengthBytes);
    if (length is <= 0 or > 1_048_576)
    {
      throw new InvalidDataException("Pipe request is too large.");
    }

    var bytes = new byte[length];
    await server.ReadExactlyAsync(bytes, cancellationToken).ConfigureAwait(false);
    var request = JsonSerializer.Deserialize<PipeRequest>(bytes)
        ?? throw new InvalidDataException("Pipe request is empty.");

    object response = request.Command switch
    {
      "status" => await StatusAsync(cancellationToken).ConfigureAwait(false),
      "adapters" => await AdaptersAsync(cancellationToken).ConfigureAwait(false),
      "enable" when request.Start is not null =>
          await EnableAsync(request.Start, cancellationToken).ConfigureAwait(false),
      "disable" => ToPipeResponse(
          await _coordinator.StopAsync(cancellationToken).ConfigureAwait(false)),
      "uninstall" => ToPipeResponse(
          await _coordinator.StopAsync(cancellationToken, uninstall: true).ConfigureAwait(false)),
      _ => new PipeResponse<WindowsStatus>(
          false,
          "COMMAND_INVALID",
          "The command is invalid.",
          null),
    };

    var responseBytes = JsonSerializer.SerializeToUtf8Bytes(response, response.GetType());
    await server.WriteAsync(BitConverter.GetBytes(responseBytes.Length), cancellationToken)
        .ConfigureAwait(false);
    await server.WriteAsync(responseBytes, cancellationToken).ConfigureAwait(false);
    await server.FlushAsync(cancellationToken).ConfigureAwait(false);
  }

  private async Task<PipeResponse<WindowsStatus>> StatusAsync(
      CancellationToken cancellationToken)
  {
    var result = await _coordinator.RefreshStatusAsync(cancellationToken).ConfigureAwait(false);
    return ToPipeResponse(result);
  }

  private async Task<PipeResponse<IReadOnlyList<NetworkAdapterSnapshot>>> AdaptersAsync(
      CancellationToken cancellationToken)
  {
    var adapters = await _network.ListAdaptersAsync(cancellationToken).ConfigureAwait(false);
    return new PipeResponse<IReadOnlyList<NetworkAdapterSnapshot>>(
        true,
        "ADAPTERS",
        "Network adapters loaded.",
        adapters);
  }

  private async Task<PipeResponse<WindowsStatus>> EnableAsync(
      StartProtectionRequest request,
      CancellationToken cancellationToken)
  {
    var result = await _coordinator.StartAsync(request, cancellationToken).ConfigureAwait(false);
    return ToPipeResponse(result);
  }

  private static PipeResponse<WindowsStatus> ToPipeResponse(OperationResult result)
  {
    return new PipeResponse<WindowsStatus>(
        result.Succeeded,
        result.Code,
        result.Message,
        result.Status);
  }
}
