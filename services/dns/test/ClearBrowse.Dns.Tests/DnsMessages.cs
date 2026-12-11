using System.Buffers.Binary;
using System.Text;

namespace ClearBrowse.Dns.Tests;

internal static class DnsMessages
{
  public static byte[] Query(ushort id, string domain)
  {
    using var stream = new MemoryStream();
    var header = new byte[12];
    BinaryPrimitives.WriteUInt16BigEndian(header, id);
    BinaryPrimitives.WriteUInt16BigEndian(header.AsSpan(2), 0x0100);
    BinaryPrimitives.WriteUInt16BigEndian(header.AsSpan(4), 1);
    stream.Write(header);

    foreach (var label in domain.Split('.'))
    {
      var bytes = Encoding.ASCII.GetBytes(label);
      stream.WriteByte((byte)bytes.Length);
      stream.Write(bytes);
    }

    stream.WriteByte(0);
    var fields = new byte[4];
    BinaryPrimitives.WriteUInt16BigEndian(fields, 1);
    BinaryPrimitives.WriteUInt16BigEndian(fields.AsSpan(2), 1);
    stream.Write(fields);
    return stream.ToArray();
  }

  public static byte[] Response(byte[] request, uint ttl = 60)
  {
    using var stream = new MemoryStream();
    var response = request.ToArray();
    BinaryPrimitives.WriteUInt16BigEndian(response.AsSpan(2), 0x8180);
    BinaryPrimitives.WriteUInt16BigEndian(response.AsSpan(6), 1);
    stream.Write(response);
    stream.Write([0xC0, 0x0C, 0x00, 0x01, 0x00, 0x01]);
    var ttlBytes = new byte[6];
    BinaryPrimitives.WriteUInt32BigEndian(ttlBytes, ttl);
    BinaryPrimitives.WriteUInt16BigEndian(ttlBytes.AsSpan(4), 4);
    stream.Write(ttlBytes);
    stream.Write([192, 0, 2, 1]);
    return stream.ToArray();
  }

  public static byte ResponseCode(byte[] response)
  {
    return (byte)(BinaryPrimitives.ReadUInt16BigEndian(response.AsSpan(2)) & 0x0F);
  }
}
