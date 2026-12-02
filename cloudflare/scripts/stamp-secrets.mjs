export function stampSecrets(stamp) {
  if (!stamp.startsWith('/9j/') || !/^[A-Za-z0-9+/]+={0,2}$/.test(stamp)) throw new Error('Expected JPEG base64.');
  const size = 4096;
  const count = Math.max(3, Math.ceil(stamp.length / size));
  if (count > 10) throw new Error('Stamp too large for private stamp storage.');
  const chunkSize = Math.ceil(stamp.length / count);
  const chunks = { STAMP_JPEG_PART_COUNT: String(count) };
  for (let n = 0; n < count; n++) chunks['STAMP_JPEG_B64_' + (n + 1)] = stamp.slice(n * chunkSize, (n + 1) * chunkSize);
  return chunks;
}
