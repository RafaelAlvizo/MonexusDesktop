import {resolveFolderPath,parseWorkspaceLink,workspaceLink,pathName,containingFolders} from '../workspaceLinks.mjs';
import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  ArrowUp,
  ChevronRight,
  Ellipsis,
  Download,
  File,
  FileText,
  Folder, History, Pencil,
  Image, CirclePlay,
  Link2,
  LockKeyhole,
  Search,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import { IconButton, More, ErrorText, useJob } from '../ui.jsx';
import { accessSummary } from './Sharing.jsx';
import { attachmentType } from '../attachmentTypes.mjs';

const typeNames = {
  folder: 'Folder',
  file: 'File',
  link: 'Link',
  upload: 'File',
  text: 'Secure text',
  document: 'Document',
  environment: 'Environment file',
  credential: 'Credential',
};
function displayItem(item) {
  return item.name ? item : {...item, name:item.title || item.id};
}
export default function FileBrowser({
  api, area, shareReference, openReference,
  name,
  path,
  dropFiles, relocate, loadFolder, canMove = () => true,
  navigate,
  items,
  page,
  uid,
  open,
  download,
  permissions,
  canManage = () => false,
  edit, editContent, history, canEditContent,
  move,
  remove,
  canRemove,
  search = '',
  onSearch,
  tools,
}) {
  const [menu, setMenu] = useState(null),
    [order, sort] = useState('name'),
    [hover, setHover] = useState('');
  const job=useJob();
  async function address() {
    const ref=parseWorkspaceLink(search.trim());
    if(ref) { openReference(ref); return; }
    const result=await resolveFolderPath(api,area,search,name,path);
    navigate(result.path);
    if(result.item) open(result.item,result.path);
  }
  const drag = useRef(null);
  const popup = useRef(null),
    trigger = useRef(null);
  function close(focus = false) {
    setMenu(null);
    if (focus) trigger.current?.focus();
  }
  useLayoutEffect(()=>{
    if(menu && popup.current) {
      const el=popup.current;
      el.style.top=Math.max(6,Math.min(menu.y,innerHeight-el.offsetHeight-6))+'px';
    }
  },[menu]);
  useEffect(() => {
    if (!menu) return;
    popup.current?.querySelector('button')?.focus();
    function outside(e) {
      if (!popup.current?.contains(e.target)) close();
    }
    function escape(e) {
      if (e.key === 'Escape') {
        e.preventDefault();
        close(true);
      }
    }
    document.addEventListener('pointerdown', outside, true);
    document.addEventListener('keydown', escape);
    window.addEventListener('resize', outside);
    return () => {
      document.removeEventListener('pointerdown', outside, true);
      document.removeEventListener('keydown', escape);
      window.removeEventListener('resize', outside);
    };
  }, [menu]);
  useEffect(() => {
    if (search && page.next && !page.loading && !page.error) page.more();
  }, [search, page.next, page.loading, page.error]);
  const list = items.map(displayItem)
    .filter(
      (n) =>
        !search ||
        [n.name, n.category, n.tags]
          .filter(Boolean)
          .join(' ')
          .toLowerCase()
          .includes(search.trim().toLowerCase()),
    )
    .sort(
      (a, b) =>
        Number(b.kind === 'folder') - Number(a.kind === 'folder') ||
        (order === 'type'
          ? (typeNames[a.kind] || a.kind || '').localeCompare(
              typeNames[b.kind] || b.kind || '',
            )
          : 0) ||
        (order === 'reverse'
          ? b.name.localeCompare(a.name)
          : a.name.localeCompare(b.name)),
    );
  function dragProps(item) {
    if (area!=='drive' || search) return {};
    function operation(e) {
      if(item.kind!=='folder') return '';
      if(e.dataTransfer.types.includes('Files')) return dropFiles ? 'upload' : '';
      return drag.current && drag.current.id!==item.id && canMove(drag.current) &&
        e.dataTransfer.types.includes('application/x-monexus-item') ? 'move' : '';
    }
    return {
      draggable:canMove(item),
      onDragStart:e=>{drag.current=item;e.dataTransfer.setData('application/x-monexus-item',item.id);e.dataTransfer.effectAllowed='move';},
      onDragEnd:()=>{drag.current=null;setHover('');},
      onDragOver:e=>{
        const op=operation(e);if(!op)return;
        e.preventDefault();e.stopPropagation();e.dataTransfer.dropEffect=op==='upload'?'copy':'move';setHover(item.id);
      },
      onDragLeave:e=>{if(!e.currentTarget.contains(e.relatedTarget))setHover('');},
      onDrop:e=>{
        const op=operation(e);setHover('');
        if(!op)return;
        e.preventDefault();e.stopPropagation();
        if(op==='upload')dropFiles(e,item.id);
        else relocate(drag.current,item.id);
        drag.current=null;
      },
      'data-drop':hover===item.id || undefined,
    };
  }
  function show(e, item, button) {
    e.preventDefault();
    trigger.current = button || e.currentTarget.querySelector('button');
    const rect = e.currentTarget.getBoundingClientRect(),
      atPointer = e.type === 'contextmenu' && (e.clientX || e.clientY);
    const anchor = {
      item,
      x: Math.max(
        6,
        Math.min(innerWidth - 208, atPointer ? e.clientX : rect.right - 198),
      ),
      y: Math.max(
        6,
        atPointer ? e.clientY : rect.bottom + 3,
      ),
    };
    if (loadFolder && item.kind === 'folder') {
      loadFolder(item.id, fresh => setMenu({...anchor,item:fresh}));
    } else setMenu(anchor);
  }
  const action = (title, Icon, fn) => (
    <button
      role="menuitem"
      onClick={() => {
        close(true);
        fn(menu.item);
      }}
    >
      <Icon size={16} />
      {title}
    </button>
  );
  return (
    <section className="file-browser">
      <div className="browser-chrome">
        <nav className="browser-path" aria-label="Folder path">
          <IconButton
            label="Up one folder"
            icon={ArrowUp}
            disabled={!path.length}
            onClick={() => navigate(path.slice(0, -1))}
          />
          <button onClick={() => navigate([])}>{name}</button>
          {path.map((f, i) => (
            <React.Fragment key={f.id}>
              <ChevronRight size={13} />
              <button onClick={() => navigate(path.slice(0, i + 1))}>
                {f.name}
              </button>
            </React.Fragment>
          ))}
        </nav>
        <label className="browser-search">
          <Search size={15} />
          <input
            type="search"
            aria-label="Search files"
            placeholder="Search or enter a path…"
            onKeyDown={e=>{if(e.key==='Enter' && /[\\/]/.test(search)) {e.preventDefault();job.run(address);}}}
            value={search}
            onChange={(e) => onSearch(e.target.value)}
          />
        </label>
      </div>
      <ErrorText error={job.error}/>
      <div className="browser-tools">
        <div className="row wrap">{tools}</div>
        <select
          aria-label="Sort items"
          value={order}
          onChange={(e) => sort(e.target.value)}
        >
          <option value="name">Name A–Z</option>
          <option value="reverse">Name Z–A</option>
          <option value="type">File type</option>
        </select>
      </div>
      <div className="file-columns">
        <span>Name</span><span>Type</span><span>Access</span><span/>
      </div>
      {list.map((n) => {
        const video = n.kind === 'file' && attachmentType(n).kind === 'video';
        const Icon =
          n.kind === 'folder'
            ? Folder
            : n.kind === 'link'
              ? Link2
              : n.mime?.startsWith('image/')
                ? Image
                : ['text', 'credential', 'environment'].includes(n.kind)
                  ? LockKeyhole
                  : video ? CirclePlay : FileText;
        return (
          <div
            key={n.id}
            className="file-row"
            {...dragProps(n)}
            onContextMenu={(e) => show(e, n)}
            onKeyDown={(e) => {
              if (e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10'))
                show(e, n);
            }}
          >
            <button className="file-title" title={video ? 'Play ' + n.name : undefined} onClick={() => open(n)}>
              <span className={'file-symbol ' + n.kind}>
                <Icon size={19} />
              </span>
              <span>
                {n.name}
                {n.kind === 'file' && !n.ready && (
                  <small>Awaiting upload</small>
                )}
              </span>
            </button>
            <span>{video ? 'Video' : typeNames[n.kind] || n.kind}</span>
            <span className="file-access">
              {n.acl
                ? accessSummary(n, uid)
                : n.managed
                  ? 'Shared with you'
                  : 'Reference grants'}
            </span>
            <IconButton
              icon={Ellipsis}
              label={'Actions for ' + n.name}
              onClick={(e) => show(e, n, e.currentTarget)}
            />
          </div>
        );
      })}
      {!list.length && !page.loading && !page.error && (
        <div className="resource-empty">
          {search ? <Search size={28} /> : <Folder size={32} />}
          <h3>{search ? 'No matching items' : 'This location is empty'}</h3>
        </div>
      )}
      <More page={page} />
      {menu && (
        <div
          ref={popup}
          className="file-menu"
          role="menu"
          aria-label={menu.item.name + ' actions'}
          style={{ left: menu.x, top: menu.y }}
          onKeyDown={(e) => {
            const opts = [...e.currentTarget.querySelectorAll('button')],
              i = opts.indexOf(document.activeElement);
            if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) {
              e.preventDefault();
              opts[
                e.key === 'Home'
                  ? 0
                  : e.key === 'End'
                    ? opts.length - 1
                    : (i + (e.key === 'ArrowDown' ? 1 : -1) + opts.length) %
                      opts.length
              ].focus();
            }
            if (e.key === 'Tab') close();
          }}
        >
          {action(
            menu.item.kind === 'file' && menu.item.ready ? 'Preview file' : 'Open',
            File,
            n => {
              const index = n.kind === 'folder' ? path.findIndex(f => f.id === n.id) : -1;
              if (index >= 0) navigate(path.slice(0,index+1));
              else if (n.topLevel) navigate([n]);
              else open(n);
            },
          )}
          {action('Share in chat',Link2,n=>shareReference(workspaceLink(area,[n.id],n.name)))}
          {action('Copy path',Folder,n=>job.run(async()=>{
            const parents=await containingFolders(api,area,n);
            await navigator.clipboard.writeText([name,...parents.map(x=>pathName(x.name)),pathName(n.name)].join('\\'));
          }))}
          {download && menu.item.kind==='file' && menu.item.ready && action('Download',Download,download)}
          {permissions &&
            canManage(menu.item) &&
            action('Permissions', ShieldCheck, permissions)}
          {edit && action('Edit details', FileText, edit)}
          {move && canMove(menu.item) &&
            (menu.item.area || menu.item.acl) &&
            action('Move to folder', Folder, move)}
          {canEditContent?.(menu.item) && <>
            {action('Edit content',Pencil,editContent)}
            {action('Version history',History,history)}
          </>}
          {remove && canRemove(menu.item) && action('Delete', Trash2, remove)}
        </div>
      )}
    </section>
  );
}
