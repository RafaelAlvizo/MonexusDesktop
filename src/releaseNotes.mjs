import notes from '../RELEASE_NOTES.md?raw';
export const releaseVersion = __MONEXUS_VERSION__;
export const releaseSections = [];
for (const line of notes.replace(/<!--[\s\S]*?-->/g, '').split(/\r?\n/)) {
  if (line.startsWith('## ')) releaseSections.push({ title: line.slice(3), items: [] });
  if (line.startsWith('- ')) releaseSections.at(-1)?.items.push(line.slice(2));
}
