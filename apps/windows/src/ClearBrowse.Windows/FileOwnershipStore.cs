using System.Text.Json;

namespace ClearBrowse.Windows;

public sealed class FileOwnershipStore : IOwnershipStore
{
  private static readonly JsonSerializerOptions JsonOptions = new()
  {
    WriteIndented = true,
  };

  private readonly string _path;

  public FileOwnershipStore(string path)
  {
    ArgumentException.ThrowIfNullOrWhiteSpace(path);
    _path = path;
  }

  public async Task<OwnershipRecord?> LoadAsync(CancellationToken cancellationToken)
  {
    try
    {
      await using var stream = File.OpenRead(_path);
      return await JsonSerializer.DeserializeAsync<OwnershipRecord>(stream, JsonOptions, cancellationToken)
          .ConfigureAwait(false);
    }
    catch (FileNotFoundException)
    {
      return null;
    }
    catch (JsonException exception)
    {
      throw new InvalidDataException("Windows DNS ownership state is corrupt.", exception);
    }
  }

  public async Task SaveAsync(
      OwnershipRecord? record,
      CancellationToken cancellationToken)
  {
    Directory.CreateDirectory(Path.GetDirectoryName(_path)!);
    var temporaryPath = $"{_path}.{Guid.NewGuid():N}.tmp";
    try
    {
      await using (var stream = new FileStream(
                       temporaryPath,
                       FileMode.CreateNew,
                       FileAccess.Write,
                       FileShare.None,
                       4096,
                       FileOptions.Asynchronous | FileOptions.WriteThrough))
      {
        await JsonSerializer.SerializeAsync(stream, record, JsonOptions, cancellationToken)
            .ConfigureAwait(false);
        await stream.FlushAsync(cancellationToken).ConfigureAwait(false);
      }

      if (File.Exists(_path))
      {
        File.Replace(temporaryPath, _path, $"{_path}.bak", ignoreMetadataErrors: true);
      }
      else
      {
        File.Move(temporaryPath, _path);
      }
    }
    catch
    {
      File.Delete(temporaryPath);
      throw;
    }
  }
}
