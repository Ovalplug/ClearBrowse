using System.Buffers.Binary;
using System.Text;

namespace ClearBrowse.Dns;

public sealed record DnsQuery(
    byte[] Message,
    string Domain,
    ushort QueryType,
    ushort QueryClass,
    string CacheKey,
    int QuestionEnd);

public static class DnsWire
{
  public const int HeaderLength = 12;
  public const int MaxUdpMessageLength = 1232;
  public const int MaxTcpMessageLength = 65535;

  public static bool TryParseQuery(ReadOnlySpan<byte> message, out DnsQuery? query)
  {
    query = null;
    if (message.Length is < HeaderLength or > MaxTcpMessageLength
        || (BinaryPrimitives.ReadUInt16BigEndian(message[2..]) & 0xF800) != 0)
    {
      return false;
    }

    var questionCount = BinaryPrimitives.ReadUInt16BigEndian(message[4..]);
    if (questionCount != 1)
    {
      return false;
    }

    if (!TryReadDomain(message, HeaderLength, out var domain, out var position)
        || position + 4 > message.Length
        || !DnsRuleSet.TryNormalizeDomain(domain, out var normalized))
    {
      return false;
    }

    var queryType = BinaryPrimitives.ReadUInt16BigEndian(message[position..]);
    var queryClass = BinaryPrimitives.ReadUInt16BigEndian(message[(position + 2)..]);
    query = new DnsQuery(
        message.ToArray(),
        normalized,
        queryType,
        queryClass,
        Convert.ToHexString(message[2..]),
        position + 4);
    return true;
  }

  public static byte[] HeaderErrorResponse(ReadOnlySpan<byte> request, byte responseCode)
  {
    var response = new byte[HeaderLength];
    if (request.Length >= 2)
    {
      request[..2].CopyTo(response);
    }

    return SetErrorHeader(response, request, responseCode);
  }

  public static byte[] ErrorResponse(DnsQuery query, byte responseCode)
  {
    var response = query.Message[..query.QuestionEnd].ToArray();
    BinaryPrimitives.WriteUInt16BigEndian(response.AsSpan(6), 0);
    BinaryPrimitives.WriteUInt16BigEndian(response.AsSpan(8), 0);
    BinaryPrimitives.WriteUInt16BigEndian(response.AsSpan(10), 0);
    return SetErrorHeader(response, query.Message, responseCode);
  }

  public static bool IsValidResponse(ReadOnlySpan<byte> request, ReadOnlySpan<byte> response)
  {
    return response.Length >= HeaderLength
        && request.Length >= 2
        && response[0] == request[0]
        && response[1] == request[1]
        && (BinaryPrimitives.ReadUInt16BigEndian(response[2..]) & 0x8000) != 0;
  }

  public static bool IsTruncated(ReadOnlySpan<byte> response)
  {
    return response.Length >= HeaderLength
        && (BinaryPrimitives.ReadUInt16BigEndian(response[2..]) & 0x0200) != 0;
  }

  public static TimeSpan CacheLifetime(ReadOnlySpan<byte> response, TimeSpan maximum)
  {
    if (response.Length < HeaderLength)
    {
      return TimeSpan.Zero;
    }

    var questionCount = BinaryPrimitives.ReadUInt16BigEndian(response[4..]);
    var answerCount = BinaryPrimitives.ReadUInt16BigEndian(response[6..]);
    var authorityCount = BinaryPrimitives.ReadUInt16BigEndian(response[8..]);
    var additionalCount = BinaryPrimitives.ReadUInt16BigEndian(response[10..]);
    var position = HeaderLength;

    for (var question = 0; question < questionCount; question++)
    {
      if (!TrySkipName(response, position, out position) || position + 4 > response.Length)
      {
        return TimeSpan.Zero;
      }

      position += 4;
    }

    uint? minimumTtl = null;
    var recordCount = answerCount + authorityCount + additionalCount;
    for (var record = 0; record < recordCount; record++)
    {
      if (!TrySkipName(response, position, out position) || position + 10 > response.Length)
      {
        return TimeSpan.Zero;
      }

      var recordType = BinaryPrimitives.ReadUInt16BigEndian(response[position..]);
      var ttl = BinaryPrimitives.ReadUInt32BigEndian(response[(position + 4)..]);
      var dataLength = BinaryPrimitives.ReadUInt16BigEndian(response[(position + 8)..]);
      position += 10;
      if (position + dataLength > response.Length)
      {
        return TimeSpan.Zero;
      }

      position += dataLength;
      if (recordType != 41)
      {
        minimumTtl = minimumTtl is null ? ttl : Math.Min(minimumTtl.Value, ttl);
      }
    }

    if (minimumTtl is null)
    {
      return TimeSpan.Zero;
    }

    var lifetime = TimeSpan.FromSeconds(Math.Min(minimumTtl.Value, (uint)maximum.TotalSeconds));
    return lifetime > TimeSpan.Zero ? lifetime : TimeSpan.Zero;
  }

  public static bool TryWithTransactionId(
      ReadOnlySpan<byte> response,
      ReadOnlySpan<byte> request,
      out byte[] rewritten)
  {
    rewritten = response.ToArray();
    if (request.Length < 2 || response.Length < 2)
    {
      return false;
    }

    rewritten[0] = request[0];
    rewritten[1] = request[1];
    return true;
  }

  public static bool TryAgeTtls(byte[] response, TimeSpan elapsed)
  {
    if (response.Length < HeaderLength)
    {
      return false;
    }

    var questionCount = BinaryPrimitives.ReadUInt16BigEndian(response.AsSpan(4));
    var recordCount = BinaryPrimitives.ReadUInt16BigEndian(response.AsSpan(6))
        + BinaryPrimitives.ReadUInt16BigEndian(response.AsSpan(8))
        + BinaryPrimitives.ReadUInt16BigEndian(response.AsSpan(10));
    var position = HeaderLength;

    for (var question = 0; question < questionCount; question++)
    {
      if (!TrySkipName(response, position, out position) || position + 4 > response.Length)
      {
        return false;
      }

      position += 4;
    }

    var elapsedSeconds = (ulong)Math.Max(0, Math.Ceiling(elapsed.TotalSeconds));
    for (var record = 0; record < recordCount; record++)
    {
      if (!TrySkipName(response, position, out position) || position + 10 > response.Length)
      {
        return false;
      }

      var ttlPosition = position + 4;
      var ttl = BinaryPrimitives.ReadUInt32BigEndian(response.AsSpan(ttlPosition));
      var agedTtl = elapsedSeconds >= ttl ? 0U : ttl - (uint)elapsedSeconds;
      BinaryPrimitives.WriteUInt32BigEndian(response.AsSpan(ttlPosition), agedTtl);

      var dataLength = BinaryPrimitives.ReadUInt16BigEndian(response.AsSpan(position + 8));
      position += 10 + dataLength;
      if (position > response.Length)
      {
        return false;
      }
    }

    return true;
  }

  private static bool TryReadDomain(
      ReadOnlySpan<byte> message,
      int start,
      out string domain,
      out int position)
  {
    domain = string.Empty;
    position = start;
    var labels = new List<string>();
    var totalLength = 0;

    while (position < message.Length)
    {
      var length = message[position++];
      if (length == 0)
      {
        domain = string.Join('.', labels);
        return domain.Length <= 253;
      }

      if ((length & 0xC0) != 0 || length > 63 || position + length > message.Length)
      {
        return false;
      }

      try
      {
        labels.Add(Encoding.ASCII.GetString(message.Slice(position, length)));
      }
      catch (DecoderFallbackException)
      {
        return false;
      }

      position += length;
      totalLength += length;
      if (totalLength > 255)
      {
        return false;
      }
    }

    return false;
  }

  private static byte[] SetErrorHeader(
      byte[] response,
      ReadOnlySpan<byte> request,
      byte responseCode)
  {
    var requestFlags = request.Length >= 4
        ? BinaryPrimitives.ReadUInt16BigEndian(request[2..])
        : 0;
    var responseFlags = (ushort)(0x8000 | (requestFlags & 0x0100) | 0x0080 | (responseCode & 0x0F));
    BinaryPrimitives.WriteUInt16BigEndian(response.AsSpan(2, 2), responseFlags);
    BinaryPrimitives.WriteUInt16BigEndian(response.AsSpan(4), 0);
    response.AsSpan(6, 6).Clear();
    if (request.Length >= HeaderLength
        && request.Length >= response.Length
        && response.Length > HeaderLength)
    {
      BinaryPrimitives.WriteUInt16BigEndian(response.AsSpan(4), 1);
    }

    return response;
  }

  private static bool TrySkipName(ReadOnlySpan<byte> message, int position, out int next)
  {
    next = position;
    while (next < message.Length)
    {
      var length = message[next++];
      if (length == 0)
      {
        return true;
      }

      if ((length & 0xC0) == 0xC0)
      {
        return ++next <= message.Length;
      }

      if ((length & 0xC0) != 0 || length > 63 || next + length > message.Length)
      {
        return false;
      }

      next += length;
    }

    return false;
  }
}
