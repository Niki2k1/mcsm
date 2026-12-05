/**
 * Non-TTY containers prefix every chunk with an 8-byte header (stream type +
 * big-endian length); strip those instead of leaking binary into the text.
 */
export function demuxDockerLogs(buffer: Buffer) {
  const chunks: string[] = [];
  let offset = 0;
  while (offset + 8 <= buffer.length) {
    const length = buffer.readUInt32BE(offset + 4);
    chunks.push(buffer.toString("utf8", offset + 8, offset + 8 + length));
    offset += 8 + length;
  }
  return chunks.join("");
}
