import {resolveFolderPath,parseWorkspaceLink,workspaceLink,pathName,containingFolders} from '../workspaceLinks.mjs';
import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowUp,
  ChevronRight,
  Ellipsis,
  Download,
  File,
  FileText,
  Folder, LayoutGrid, List,
  Image,
  Link2,
  LockKeyhole,
  Search,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import { IconButton, More, ErrorText, useJob } from '../ui.jsx';
import { accessSummary } from './Sharing.jsx';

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
const imageName = /\.(png|jpe?g|webp|gif|avif|bmp)$/i;
function displayItem(item) {
  return item.name ? item : {...item, name:item.title || item.id};
}
function Thumbnail({ api, item, icon:Icon }) {
  const ref = useRef(null), [url,setUrl] = useState('');
  useEffect(() => {
    if (!item.file || !item.ready || !(item.mime?.startsWith('image/') || imageName.test(item.name))) return;
    const limit = 8 * 1024 * 1024;
    if (item.size > limit) return;
    const abort = new AbortController();
    let objectUrl;
    const observer = new IntersectionObserver(async entries => {
      if (!entries.some(entry => entry.isIntersecting)) return;
      observer.disconnect();
      try {
        const response = await api.fileResponse(item.file,abort.signal);
        if (Number(response.headers.get('Content-Length')) > limit) { abort.abort(); return; }
        const blob = await response.blob();
        if (!abort.signal.aborted && blob.size <= limit) { objectUrl = URL.createObjectURL(blob); setUrl(objectUrl); }
      } catch { /* Keep the file icon if a preview cannot load. */ }
    });
    observer.observe(ref.current);
    return () => { abort.abort(); observer.disconnect(); if (objectUrl) URL.revokeObjectURL(objectUrl); };
  }, [api,item.file,item.ready,item.mime,item.size,item.name]);
  return <span ref={ref} className={'drive-thumbnail ' + item.kind}>
    {url ? <img src={url} alt="" onError={() => setUrl('')}/> : <Icon strokeWidth={1.35}/>}</span>;
}
export default function FileBrowser({
  drive = false, api, area, shareReference, openReference,
  name,
  path,
  roots = [], dropFiles, relocate, loadFolder, canMove = () => true,
  navigate,
  items,
  page,
  uid,
  open,
  download,
  permissions,
  canManage = () => false,
  edit,
  move,
  remove,
  canRemove,
  search = '',
  onSearch,
  tools,
}) {
  const [menu, setMenu] = useState(null),
    [order, sort] = useState(() => drive ? localStorage.getItem('monexus.drive.sort.'+uid) || 'custom' : 'name'),
    [orders, setOrders] = useState(() => {
      try { return JSON.parse(localStorage.getItem('monexus.drive.order.' + uid)) || {}; } catch { return {}; }
    }),
    [hover, setHover] = useState(''),
    [layout, arrange] = useState(() => localStorage.getItem('monexus.drive.view.' + uid) || 'grid');
  const job=useJob();
  async function address() {
    const ref=parseWorkspaceLink(search.trim());
    if(ref) { openReference(ref); return; }
    const result=await resolveFolderPath(api,area,search,name,path);
    navigate(result.path);
    if(result.item) open(result.item,result.path);
  }
  const grid = drive && layout === 'grid';
  const folder = path.at(-1)?.id || '', location = folder || '$drive';
  const drag = useRef(null);
  const chooseSort = value => {
    sort(value);
    if (drive) localStorage.setItem('monexus.drive.sort.'+uid,value);
  };
  function rank(group,id) {
    const ix = orders[group]?.indexOf(id) ?? -1;
    return ix < 0 ? Infinity : ix;
  }
  const popup = useRef(null),
    trigger = useRef(null);
  function close(focus = false) {
    setMenu(null);
    if (focus) trigger.current?.focus();
  }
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
        (order === 'custom' ? rank(location,a.id)-rank(location,b.id) : 0) ||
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
  const sortedRoots = roots.map(displayItem).sort((a,b) =>
    rank('$roots',a.id)-rank('$roots',b.id) || a.name.localeCompare(b.name));
  function reorder(group,source,target,after) {
    const rows = group === '$roots' ? sortedRoots : list;
    const ids = rows.map(n=>n.id).filter(id=>id!==source);
    ids.splice(ids.indexOf(target) + Number(after),0,source);
    const next = {...orders,[group]:[...ids,...(orders[group] || []).filter(id=>!ids.includes(id))]};
    setOrders(next); localStorage.setItem('monexus.drive.order.'+uid,JSON.stringify(next)); chooseSort('custom');
  }
  function dragProps(item, group, destination, sidebar=false) {
    if (!drive || search) return {};
    function operation(e) {
      if (e.dataTransfer.types.includes('Files')) return dropFiles && destination !== undefined ? 'upload' : '';
      const source = drag.current;
      if (!source || !e.dataTransfer.types.includes('application/x-monexus-item') || source.item.id === item?.id) return '';
      const box=e.currentTarget.getBoundingClientRect();
      const part=grid && !sidebar ? (e.clientX-box.left)/box.width : (e.clientY-box.top)/box.height;
      if (item && group && source.group === group && (destination === undefined || part < .25 || part > .75))
        return part < .5 ? 'before' : 'after';
      return destination !== undefined && canMove(source.item) && (source.item.folder !== destination || source.item.topLevel)
        ? 'move' : '';
    }
    const key=item?.id || '$drive';
    return {
      draggable:!!item,
      onDragStart:item ? e => {
        drag.current={item,group}; e.dataTransfer.setData('application/x-monexus-item',item.id);
        e.dataTransfer.effectAllowed='move';
      } : undefined,
      onDragEnd:() => { drag.current=null; setHover(''); },
      onDragOver:e => {
        const op=operation(e);
        if (!op) return;
        e.preventDefault(); e.stopPropagation(); e.dataTransfer.dropEffect=op==='upload'?'copy':'move'; setHover(key+':'+op);
      },
      onDragLeave:e => { if (!e.currentTarget.contains(e.relatedTarget)) setHover(''); },
      onDrop:e => {
        const op=operation(e); setHover('');
        if (!op) return;
        e.preventDefault(); e.stopPropagation();
        if (op==='upload') dropFiles(e,destination);
        else if (op==='move') relocate(drag.current.item,destination);
        else reorder(group,drag.current.item.id,key,op==='after');
        drag.current=null;
      },
      'data-drop':hover.startsWith(key+':') ? hover.slice(key.length+1) : undefined,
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
        Math.min(innerHeight - 210, atPointer ? e.clientY : rect.bottom + 3),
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
    <section className={"file-browser" + (drive ? " drive-explorer" : "")}>
      <div className="browser-chrome">
        <nav className="browser-path" aria-label="Folder path">
          <IconButton
            label="Up one folder"
            icon={ArrowUp}
            disabled={!path.length}
            onClick={() => navigate(path.slice(0, -1))}
          />
          {!path[0]?.topLevel && <button onClick={() => navigate([])}>{name}</button>}
          {path.map((f, i) => (
            <React.Fragment key={f.id}>
              {(i > 0 || !f.topLevel) && <ChevronRight size={13} />}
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
        {drive && <div className="drive-layout" aria-label="Drive view">{[['grid',LayoutGrid],['list',List]].map(([value,Icon]) =>
          <button key={value} aria-label={value + ' view'} aria-pressed={value === layout} onClick={() => {
            arrange(value); localStorage.setItem('monexus.drive.view.' + uid,value);
          }}><Icon size={16}/></button>)}</div>}
        <select
          aria-label="Sort items"
          value={order}
          onChange={(e) => chooseSort(e.target.value)}
        >
          {drive && <option value="custom">Custom order</option>}
          <option value="name">Name A–Z</option>
          <option value="reverse">Name Z–A</option>
          <option value="type">File type</option>
        </select>
      </div>
      <div className={drive ? 'drive-body' : undefined}>
      {drive && <nav className="drive-folders" aria-label="Drive folders">
        {[null,...sortedRoots].map(root => {
          const selected = root ? root.id === path[0]?.id : !path[0]?.topLevel;
          const depth = root ? 1 : 0;
          return <React.Fragment key={root?.id || '$drive'}>
            <button {...dragProps(root,root ? '$roots' : null,root?.id || '',true)}
              aria-current={selected && path.length===depth ? 'location' : undefined}
              onContextMenu={root ? e=>show(e,root,e.currentTarget) : undefined}
              onClick={()=>navigate(root ? [root] : [])}><Folder size={16}/>{root?.name || name}</button>
            {selected && path.slice(depth).map((f,i)=><button key={f.id}
              {...dragProps(f.rev ? f : null,null,f.id,true)} style={{paddingLeft:12+Math.min(i+1,5)*9}}
              onContextMenu={e=>show(e,{...f,kind:'folder'},e.currentTarget)}
              onClick={()=>navigate(path.slice(0,depth+i+1))}><Folder size={15}/>{f.name}</button>)}
            {selected && list.filter(n=>n.kind==='folder').map(f=><button key={f.id}
              {...dragProps(f,location,f.id,true)} onContextMenu={e=>show(e,f,e.currentTarget)}
              style={{paddingLeft:12+Math.min(path.length-depth+1,5)*9}} onClick={()=>open(f)}><Folder size={15}/>{f.name}</button>)}
          </React.Fragment>;
        })}
      </nav>}
      <div className={drive ? "drive-contents" : undefined}>
      {!grid && <div className="file-columns">
        <span>Name</span>
        <span>Type</span>
        <span>Access</span>
        <span />
      </div>}
      <div className={grid ? "drive-grid" : undefined}>
      {list.map((n) => {
        const Icon =
          n.kind === 'folder'
            ? Folder
            : n.kind === 'link'
              ? Link2
              : n.mime?.startsWith('image/')
                ? Image
                : ['text', 'credential', 'environment'].includes(n.kind)
                  ? LockKeyhole
                  : FileText;
        return (
          <div
            key={n.id}
            className={grid ? "drive-item" : "file-row"}
            {...dragProps(n,location,n.kind==='folder' ? n.id : undefined)}
            onContextMenu={(e) => show(e, n)}
            onKeyDown={(e) => {
              if (e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10'))
                show(e, n);
            }}
          >
            <button className="file-title" onClick={() => open(n)}>
              {grid ? <Thumbnail api={api} item={n} icon={Icon}/> : <span className={'file-symbol ' + n.kind}>
                <Icon size={19} />
              </span>}
              <span>
                {n.name}
                {n.kind === 'file' && !n.ready && (
                  <small>Awaiting upload</small>
                )}
              </span>
            </button>
            {!grid && <><span>{typeNames[n.kind] || n.kind}</span>
            <span className="file-access">
              {n.acl
                ? accessSummary(n, uid)
                : n.managed
                  ? 'Shared with you'
                  : 'Reference grants'}
            </span></>}
            <IconButton
              icon={Ellipsis}
              label={'Actions for ' + n.name}
              onClick={(e) => show(e, n, e.currentTarget)}
            />
          </div>
        );
      })}
      </div>
      {!list.length && !page.loading && !page.error && (
        <div className="resource-empty">
          {search ? <Search size={28} /> : <Folder size={32} />}
          <h3>{search ? 'No matching items' : 'This location is empty'}</h3>
        </div>
      )}
      <More page={page} />
      </div></div>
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
          {drive && menu.item.kind === 'folder' && !menu.item.topLevel && canMove(menu.item) &&
            action('Move to top level',Folder,n=>relocate(n,'',true))}
          {remove && canRemove(menu.item) && action('Delete', Trash2, remove)}
        </div>
      )}
    </section>
  );
}
