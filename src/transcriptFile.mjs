function clock(ms) {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  return [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60]
    .map((n) => String(n).padStart(2, '0'))
    .join(':');
}
export function transcriptFile(info, lines) {
  const started = new Date(info.startedAt);
  const date = started.toISOString().slice(0, 10);
  const title =
    info.title
      .replace(/[<>:"/\\|?*\u0000-\u001f]/g, ' ')
      .trim()
      .slice(0, 90) || 'Meeting';
  const sorted = [...lines].sort((a, b) => a.at - b.at || a.id.localeCompare(b.id));
  const entries = sorted.map(
    (line) => '[' + clock(line.at - info.startedAt) + '] ' + line.name + '\r\n' + line.text.trim(),
  );
  const body =
    [
      info.title,
      'Meeting transcription',
      'Started ' + started.toISOString(),
      'Ended ' + new Date(info.endedAt).toISOString(),
    ].join('\r\n') +
    '\r\n\r\n' +
    (entries.join('\r\n\r\n') || 'No speech was transcribed.') +
    '\r\n';
  return { name: date + ' ' + title + ' - Transcription.txt', body };
}
