import { attachmentType } from '../functions/core/attachmentTypes.mjs';
export { attachmentType };

export async function identifyPreview(file, blob) {
  let type = attachmentType(file);
  if (type.kind !== 'other') return type;
  const b = new Uint8Array(await blob.slice(0, 2048).arrayBuffer());
  const signature = (...bytes) => bytes.every((v, i) => v === b[i]);
  const prefix = new TextDecoder().decode(b);
  if (prefix.startsWith('%PDF-')) return { kind: 'pdf', mime: 'application/pdf' };
  if (signature(0x89, 80, 78, 71)) return { kind: 'image', mime: 'image/png' };
  if (signature(0xff, 0xd8, 0xff)) return { kind: 'image', mime: 'image/jpeg' };
  if (prefix.startsWith('GIF8')) return { kind: 'image', mime: 'image/gif' };
  if (prefix.slice(0, 4) === 'RIFF' && prefix.slice(8, 12) === 'WEBP')
    return { kind: 'image', mime: 'image/webp' };
  if (prefix.slice(0, 4) === 'RIFF' && prefix.slice(8, 12) === 'WAVE')
    return { kind: 'audio', mime: 'audio/wav' };
  if (signature(73, 73, 42, 0) || signature(77, 77, 0, 42))
    return { kind: 'image', mime: 'image/tiff' };
  if (prefix.slice(4, 8) === 'ftyp') {
    const brand = prefix.slice(8, 12);
    if (['heic', 'heix', 'hevc', 'hevx', 'mif1', 'msf1'].includes(brand))
      return { kind: 'image', mime: 'image/heif' };
    if (['avif', 'avis'].includes(brand)) return { kind: 'image', mime: 'image/avif' };
    if (brand.startsWith('M4A')) return { kind: 'audio', mime: 'audio/mp4' };
    return { kind: 'video', mime: 'video/mp4' };
  }
  if (signature(0x50, 0x4b, 3, 4)) return { kind: 'archive' };
  if (
    signature(0xff, 0xfe) ||
    signature(0xfe, 0xff) ||
    (!b.some((v) => v === 0 || v < 8) && !prefix.includes('\ufffd'))
  )
    return { kind: 'text' };
  return type;
}
