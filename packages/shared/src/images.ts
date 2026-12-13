/**
 * Facts about image bytes that more than one component has to agree on.
 *
 * A subpath of its own rather than the root export: neither caller is the
 * extension, and keeping this out of the root means nothing here can ever be
 * what makes the root unsafe for a browser (invariant 6).
 */

/**
 * Whether a PNG is animated (APNG): an `acTL` chunk before the first `IDAT`.
 *
 * libvips decodes only an APNG's default image and reports no `pages` for it,
 * so a metadata check cannot see the animation. Anything that re-encodes a PNG
 * has to ask this first, or a still frame stands in for the animation: the
 * site's resized copies (ADR 0049) and the processor's lossless WebP
 * (ADR 0058) both do.
 */
export function isAnimatedPng(bytes: Uint8Array): boolean {
  if (bytes.length < 16 || bytes[0] !== 0x89 || bytes[1] !== 0x50) {
    return false;
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let at = 8;
  while (at + 8 <= bytes.length) {
    const type = String.fromCharCode(...bytes.subarray(at + 4, at + 8));
    if (type === "acTL") return true;
    if (type === "IDAT" || type === "IEND") return false;
    // Length, type and CRC around the chunk's data.
    at += 12 + view.getUint32(at);
  }
  return false;
}
