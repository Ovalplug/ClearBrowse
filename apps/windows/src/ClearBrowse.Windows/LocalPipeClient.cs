using System.IO.Pipes;
using System.Text;
using System.Text.Json;

namespace ClearBrowse.Windows;

public static class LocalPipeClient
{
  public const string PipeName = "ClearBrowse.Windows.Service";

  public static async Task<PipeResponse<T>> CallAsync<T>(
      PipeRequest request,
      CancellationToken cancellationToken)
  {
    using var client = new NamedPipeClientStream(
        ".",
        PipeName,
        PipeDirection.InOut,
        PipeOptions.Asynchronous);
    try
    {
      await client.ConnectAsync(2_000, cancellationToken).ConfigureAwait(false);
    }
    catch (TimeoutException exception)
    {
      throw new IOException("ClearBrowse Windows service is unavailable.", exception);
    }

    var json = JsonSerializer.Serialize(request);
    var bytes = Encoding.UTF8.GetBytes(json);
    var length = BitConverter.GetBytes(bytes.Length);
    await client.WriteAsync(length, cancellationToken).ConfigureAwait(false);
    await client.WriteAsync(bytes, cancellationToken).ConfigureAwait(false);
    await client.FlushAsync(cancellationToken).ConfigureAwait(false);

    var responseLengthBytes = new byte[4];
    await client.ReadExactlyAsync(responseLengthBytes, cancellationToken).ConfigureAwait(false);
    var responseLength = BitConverter.ToInt32(responseLengthBytes);
    if (responseLength is <= 0 or > 1_048_576)
    {
      throw new InvalidDataException("Service returned an invalid response frame.");
    }

    var responseBytes = new byte[responseLength];
    await client.ReadExactlyAsync(responseBytes, cancellationToken).ConfigureAwait(false);
    return JsonSerializer.Deserialize<PipeResponse<T>>(responseBytes)
        ?? throw new InvalidDataException("Service returned an empty response.");
  }
}
