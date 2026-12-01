const extensions = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  gif: 'image/gif',
  bmp: 'image/bmp',
  jfif: 'image/jpeg',
  apng: 'image/png',
  tif: 'image/tiff',
  tiff: 'image/tiff',
  heif: 'image/heif',
  heic: 'image/heic',
  avif: 'image/avif',
  svg: 'image/svg+xml',
  ico: 'image/x-icon',
  mp4: 'video/mp4',
  m4v: 'video/mp4',
  webm: 'video/webm',
  mov: 'video/quicktime',
  mkv: 'video/x-matroska',
  avi: 'video/x-msvideo',
  ogv: 'video/ogg',
  mp3: 'audio/mpeg',
  m4a: 'audio/mp4',
  wav: 'audio/wav',
  ogg: 'audio/ogg',
  opus: 'audio/ogg',
  flac: 'audio/flac',
  aac: 'audio/aac',
  pdf: 'application/pdf',
};
export function attachmentType(file) {
  const ext = (file.name || '').split('.').pop().toLowerCase();
  const stored = String(file.mime || file.type || file.contentType || '')
    .split(';')[0]
    .trim()
    .toLowerCase();
  const mime =
    /^(image|audio|video)\//.test(stored) || stored === 'application/pdf'
      ? stored
      : extensions[ext] || stored;
  const kind = mime?.split('/')[0];
  if (['image', 'audio', 'video'].includes(kind)) return { kind, mime };
  if (mime === 'application/pdf') return { kind: 'pdf', mime };
  if (['docx', 'pptx', 'xlsx', 'odt', 'odp', 'ods'].includes(ext)) return { kind: 'office', ext };
  if (
    ['zip', 'epub', 'jar'].includes(ext) ||
    ['application/zip', 'application/x-zip-compressed'].includes(stored)
  )
    return { kind: 'archive' };
  if (
    stored.startsWith('text/') ||
    [
      'txt',
      'csv',
      'tsv',
      'md',
      'json',
      'xml',
      'yaml',
      'yml',
      'log',
      'html',
      'css',
      'js',
      'jsx',
      'ts',
      'tsx',
      'py',
      'rtf',
      'toml',
      'ini',
      'sql',
      'srt',
      'vtt',
    ].includes(ext)
  )
    return { kind: 'text' };
  return { kind: 'other' };
}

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
