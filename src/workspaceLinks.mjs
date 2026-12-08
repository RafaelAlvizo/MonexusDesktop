const idPattern = /^[a-zA-Z0-9_-]{1,128}$/;
export function workspaceLink(area, ids, label) {
  return 'monexus://' + [area,...ids].join('/') + '#' + encodeURIComponent(label);
}
export function parseWorkspaceLink(text) {
  const match = /^monexus:\/\/(ticket|drive|docs|vault)\/([^#?\s]+)(?:#([^\s]*))?$/.exec(text);
  if (!match) return null;
  const [,area,path,fragment] = match, ids = path.split('/');
  if (ids.length !== (area === 'ticket' ? 2 : 1) || !ids.every(id => idPattern.test(id))) return null;
  try { return {area,ids,label:decodeURIComponent(fragment || '') || area}; } catch { return null; }
}
export function pathName(name) {
  return name.replaceAll('%','%25').replaceAll('/','%2F').replaceAll('\\','%5C');
}
export async function resolveFolderPath(api,area,input,root,current = []) {
  const raw=input.trim(), parts=raw.split(/[\\/]+/).filter(Boolean);
  const rooted=parts[0]?.toLowerCase()===root.toLowerCase();
  if(rooted) parts.shift();
  const path=rooted || /^[\\/]/.test(raw) ? [] : [...current];
  let item;
  for (const [i,segment] of parts.entries()) {
    if(segment==='.' || segment==='..') {
      if(segment==='..') path.pop();
      item=null; continue;
    }
    const part=segment.replace(/%(25|2F|5C)/gi,code=>decodeURIComponent(code));
    const matches = [];
    for (const location of area==='drive' && !path.length ? ['drive','roots'] : [null]) {
      let cursor = null;
      do {
        const page = await api.command(area==='vault'?'vault.list':'library.list',{
          ...(area!=='vault' && {area}),...(location && {location}),folder:path.at(-1)?.id || '',cursor
        });
        matches.push(...page.items.filter(n => (n.name || n.title)?.toLowerCase() === part.toLowerCase()));
        cursor=page.next;
      } while (cursor);
    }
    if (matches.length!==1) throw Error(matches.length ? 'Several items match “'+part+'”. Open the item from search.' : 'Cannot find “'+part+'” in this location.');
    item=matches[0];
    if(item.kind==='folder') path.push(item);
    else if(i!==parts.length-1) throw Error('“'+part+'” is not a folder.');
  }
  return {path, item:item?.kind==='folder' ? null : item};
}

export async function containingFolders(api,area,item) {
  const folders = [], seen = new Set([item.id]);
  let id = item.folder;
  while (id && !seen.has(id) && folders.length<32) {
    seen.add(id);
    let parent;
    try { parent = await api.command(area==='vault'?'vault.item':'library.shared',{id}); }
    catch(e) { if(String(e.code).endsWith('permission-denied') || String(e.code).endsWith('not-found')) break; throw e; }
    folders.unshift(parent); id=parent.folder;
  }
  return folders;
}
