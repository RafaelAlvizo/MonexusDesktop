import {containingFolders} from '../workspaceLinks.mjs';
import FileBrowser from './FileBrowser.jsx';
import FileViewer from './FileViewer.jsx';
import { PeoplePicker } from './Sharing.jsx';
import {
  Permissions,
  MoveItem,
  ViewAccess,
  accessSummary,
} from './Sharing.jsx';
import React, { useState } from 'react';
import {
  Github, Globe, MessageCircle, Search, Star,
  Plus,
  Folder,
  Link2,
  Settings2,
  ExternalLink,
  Trash2,
} from 'lucide-react';
import {
  isAdmin,
  newId,
  aclAllows,
  mayContribute,
} from '../../functions/core/model.mjs';
import {
  Btn,
  IconButton,
  Modal,
  Label,
  Tabs,
  Empty,
  ErrorText,
  More,
  usePages, useViewRefresh, useLoad,
  useJob,
  openLink,
  saveFile,
} from '../ui.jsx';
const names = { docs: 'Documentation', drive: 'Drive', links: 'Apps & links' };
function Editor({
  api,
  area,
  folder,
  scope,
  initial,
  members,
  saved,
  onClose,
  canManage,
  kind,
  topLevel = false, dropped = [],
}) {
  const [v, set] = useState(
      () =>
        initial || {
          id: newId('r'),
          name: dropped[0]?.name.slice(0,160) || '',
          url: '',
          description: '',
          area,
          folder,
          ...(topLevel ? {topLevel:true} : {}),
          kind: kind || 'link',
          category: '',
          tags: '',
          acl: { everyone: true, roles: [], users: [], exclude: [] },
        },
    ),
    [files, choose] = useState(dropped),
    entries = React.useRef(new Map()),
    [uploading, setUploading] = useState(''),
    [pct, progress] = useState(0),
    [task, setTask] = useState(null),
    [paused, pause] = useState(false),
    job = useJob(),
    patch = (o) => set({ ...v, ...o });
  const submit = () =>
    job.run(async () => {
      if (area === 'links') await api.command('links.save', { ...v, scope });
      else if (v.kind === 'file' && !v.ready) {
        if (!files.length) throw Error('Choose one or more files.');
        const failed = [];
        for (const [index,file] of files.entries()) {
          let entry = entries.current.get(file);
          if (!entry) {
            entry = {id:index === 0 ? v.id : newId('r'), blob:newId('f'), created:!!initial && !canManage};
            entries.current.set(file,entry);
          }
          if (entry.done) continue;
          setUploading((index+1) + ' of ' + files.length + ' · ' + file.name);
          progress(0); pause(false); setTask(null);
          try {
            if (!file.size) throw Error('The file is empty.');
            if (!entry.created) {
              try {
                await api.command('library.save',{...v,id:entry.id,name:files.length === 1 ? v.name : file.name.slice(0,160)});
              } catch (error) {
                // Recover a lost creation response for this newly generated item only.
                if (initial) throw error;
                const found = await api.command('library.shared',{id:entry.id}).catch(() => null);
                if (!found || found.by !== api.uid || found.kind !== 'file' || found.folder !== folder) throw error;
              }
              entry.created=true;
            }
            if (entry.stored) await api.command('file.finish',{id:entry.blob});
            else await api.upload({kind:'library',container:'library',item:entry.id},file,progress,setTask,
              entry.blob,() => {entry.stored=true;});
            entry.done=true;
          } catch (error) {
            failed.push(file.name + ' — ' + error.message);
          }
        }
        if (failed.length) throw Error(failed.join('\n'));
      } else await api.command('library.save', v);
      saved();
    });
  React.useEffect(() => { if (dropped.length) submit(); }, []);
  return (
    <Modal
      title={
        initial
          ? 'Edit details'
          : v.kind === 'folder'
            ? topLevel ? 'New top-level folder' : 'New folder'
            : v.kind === 'file'
              ? 'Upload file'
              : 'New link'
      }
      onClose={() => {
        if (!job.busy) onClose();
      }}
    >
      <div className="form-body scroll">
        {v.kind === 'file' && !v.ready && (
          <Label name={initial ? 'Choose a file' : 'Choose files'}>
            <input
              type="file"
              multiple={!initial}
              disabled={job.busy || entries.current.size > 0}
              onChange={(e) => {
                const selected = Array.from(e.target.files);
                choose(selected);
                if (selected.length) patch({name:selected[0].name.slice(0,160)});
              }}
            />
          </Label>
        )}
        {files.length > 1 ? <p>{files.length} files selected</p> : <Label name={v.kind === 'folder' ? 'Folder name' : 'Name'}>
          <input
            value={v.name}
            onChange={(e) => patch({ name: e.target.value })}
          />
        </Label>}
        {(area === 'links' || v.kind === 'link') && (
          <Label name="Address">
            <input
              type="url"
              placeholder="https://"
              value={v.url || ''}
              onChange={(e) => patch({ url: e.target.value })}
            />
          </Label>
        )}
        {area === 'links' ? (
          <Label name="Description">
            <textarea
              value={v.description}
              onChange={(e) => patch({ description: e.target.value })}
            />
          </Label>
        ) : (
          <>
            {canManage && !initial && (
              <details>
                <summary>Permissions · {accessSummary(v, api.uid)}</summary>
                <ViewAccess {...{ api, members }} value={v} change={patch} />
              </details>
            )}
            <details>
              <summary>Category and tags</summary>
              <div className="form-grid">
                <Label name="Category">
                  <input
                    value={v.category}
                    onChange={(e) => patch({ category: e.target.value })}
                  />
                </Label>
                <Label name="Tags">
                  <input
                    value={v.tags}
                    onChange={(e) => patch({ tags: e.target.value })}
                  />
                </Label>
              </div>
            </details>
          </>
        )}
        {uploading && <small role="status">{uploading}</small>}
        {job.busy && files.length > 0 && (
          <div className="row">
            <progress value={pct} max={100} />
            {pct}%
            {task && (
              <Btn
                onClick={() => {
                  paused ? task.resume() : task.pause();
                  pause(!paused);
                }}
              >
                {paused ? 'Resume' : 'Pause'}
              </Btn>
            )}
          </div>
        )}
        <ErrorText error={job.error} />
      </div>
      <footer>
        <Btn onClick={onClose} disabled={job.busy}>
          Close
        </Btn>
        <Btn
          kind="primary"
          disabled={job.busy || !v.name.trim()}
          onClick={submit}
        >
          {initial
            ? 'Save changes'
            : v.kind === 'file'
              ? 'Upload file'
              : v.kind === 'folder'
                ? 'Create folder'
                : 'Save link'}
        </Btn>
      </footer>
    </Modal>
  );
}
function ShareFile({api,me,members,item,manage,close}) {
  const [selected,select]=useState([]),[query,search]=useState(''),job=useJob();
  const people=members.filter(p=>p.active && p.id!==me.id && p.name.toLowerCase().includes(query.toLowerCase()));
  return <Modal title={'Share '+item.name} onClose={close}><div className="form-body scroll stack">
    <input type="search" aria-label="Find teammates" placeholder="Find teammates" value={query} onChange={e=>search(e.target.value)}/>
    <PeoplePicker label="Send to" options={people} value={selected} change={select}/>
    <small>Recipients receive this file in their workspace inbox. Their existing access applies.</small><ErrorText error={job.error}/>
    </div><footer>{manage && <Btn onClick={manage}>Manage access</Btn>}<Btn onClick={close}>Cancel</Btn><Btn kind="primary" disabled={!selected.length || job.busy}
      onClick={()=>job.run(async()=>{await api.command('library.share',{id:item.id,recipients:selected});close();})}>Share file</Btn></footer></Modal>;
}
function linkInfo(value) {
  try {
    const url=new URL(value),host=url.hostname.toLowerCase().replace(/^www\./,'');
    return {host,route:url.pathname==='/'?'':url.pathname,Icon:host==='github.com'?Github:
      ['chatgpt.com','claude.ai','gemini.google.com'].includes(host)?MessageCircle:Globe};
  } catch {return {host:'',route:'',Icon:Globe};}
}
export default function Resources({ api, me, members, area, contributions, sharedId, shareReference, openReference }) {
  const [scope, setScope] = useState(() =>
      sessionStorage.getItem('monexus.links.' + me.id) === 'personal'
        ? 'personal'
        : 'company',
    ),
    [folders, path] = useState(() => {
      try {
        return (
          JSON.parse(
            sessionStorage.getItem('monexus.folders.' + me.id + '.' + area),
          ) || []
        );
      } catch {
        return [];
      }
    }),
    [search, find] = useState(''),
    [stars,setStars]=useState(()=>{try{return JSON.parse(localStorage.getItem('monexus.starredLinks.'+me.id)) || [];}catch{return [];}}),
    [kind, setKind] = useState('link'),
    [permission, setPermission] = useState(null),
    [moving, setMoving] = useState(null),
    [destination, setDestination] = useState(null),
    [editing, edit] = useState(undefined),
    [remove, confirm] = useState(null),
    [invitation, setInvitation] = useState(null), [sharing,share]=useState(null),
    [dragging, setDragging] = useState(false),
    [dropStatus, setDropStatus] = useState(''),
    job = useJob();
  React.useEffect(() => {
    if (!sharedId) return;
    let active = true;
    api.command('library.shared', {id: sharedId}).then(async n => {
      if(n.area!==area) throw Error('This reference belongs to a different library.');
      const parents=await containingFolders(api,area,n);
      if (!active) return;
      path(n.kind==='folder'?[...parents,n]:parents);
      if(n.kind!=='folder') setInvitation(n);
    }).catch(e => { if (active) job.setError(e.message); });
    return () => { active = false; };
  }, [api, sharedId]);
  const [term,setTerm]=useState('');
  React.useEffect(()=>{const t=setTimeout(()=>setTerm(/[\\/]/.test(search)?'':search.trim().slice(0,160)),200);return ()=>clearTimeout(t);},[search]);
  const folder = folders.at(-1)?.id || '',
    links = area === 'links',
    page = usePages(
      api,
      links ? 'links.list' : 'library.list',
      links ? { scope } : { area, folder, ...(term ? {search:term} : area === 'drive' ? {location:'drive'} : {}) },
    ),
    canEdit = isAdmin(me) || (links && scope === 'personal'),
    canUpload =
      mayContribute(
        contributions,
        area === 'drive' ? 'drive' : 'docsFiles',
        me,
      ) ||
      (area === 'drive' &&
        !contributions.drive &&
        aclAllows(folders.at(-1)?.uploadAcl, me)),
    canLink = mayContribute(
      contributions,
      area === 'drive' ? 'drive' : 'docs',
      me,
    );
  const roots = useLoad(async () => {
    if (area !== 'drive') return [];
    const result = [];
    let cursor;
    do {
      const block = await api.command('library.list',{area,folder:'',location:'roots',cursor:cursor || null});
      result.push(...block.items);
      cursor = block.next;
    } while (cursor);
    return result;
  },[api,area]);
  const refresh = () => { page.refresh(); roots.refresh(); };
  useViewRefresh(area, refresh);
  React.useEffect(() => {
    sessionStorage.setItem(
      'monexus.folders.' + me.id + '.' + area,
      JSON.stringify(
        folders.map(({ id, name, uploadAcl, topLevel, rev, kind, folder, by }) =>
          ({ id, name, uploadAcl, topLevel, rev, kind, folder, by })),
      ),
    );
  }, [folders, me.id, area]);
  const create = (k, target = null) => {
    setDestination(target);
    setKind(k);
    edit(null);
  };
  const finish = () => {
    edit(undefined);
    setPermission(null);
    setMoving(null);
    setDestination(null);
    refresh();
  };
  function acceptsDrop(transfer) {
    if (area === 'drive') return transfer.types.includes('Files');
    return area === 'docs' && Array.from(transfer.types).some(type =>
      ['Files', 'text/uri-list', 'text/plain'].includes(type));
  }
  function drop(e, target = folder) {
    if (!acceptsDrop(e.dataTransfer)) return;
    e.preventDefault();
    setDragging(false);
    const files = Array.from(e.dataTransfer.files);
    if (files.length && (area === 'drive' || !e.dataTransfer.getData('text/uri-list'))) {
      if (!canUpload) job.setError('You need permission to upload files here.');
      else create('file',{folder:target,files});
      return;
    }
    const raw = e.dataTransfer.getData('text/uri-list') || e.dataTransfer.getData('text/plain');
    const links = files.length && !e.dataTransfer.getData('text/uri-list') ? [] :
      raw.split(/\r?\n/).map(x => x.trim()).filter(x => x && !x.startsWith('#'));
    job.run(async () => {
      if (files.length && !canUpload) throw Error('You need permission to upload document files.');
      if (links.length && !canLink) throw Error('You need permission to add document links.');
      const urls = [...new Set(links)].map(value => {
        if (!/^https?:\/\//i.test(value)) throw Error('Drop an HTTP or HTTPS link.');
        return new URL(value);
      });
      const base = { area, folder, acl: { everyone: true } };
      try {
        for (const file of files) {
          if (!file.size) throw Error('Cannot upload an empty file: ' + file.name);
          setDropStatus('Uploading ' + file.name);
          const key = await api.command('library.save', {
            ...base, id: newId('r'), kind: 'file', name: file.name.slice(0, 160),
          });
          await api.upload({ kind: 'library', container: 'library', item: key }, file,
            pct => setDropStatus('Uploading ' + file.name + ' · ' + pct + '%'));
        }
        for (const url of urls) {
          setDropStatus('Saving link…');
          await api.command('library.save', {
            ...base, id: newId('r'), kind: 'link', name: (url.host + url.pathname).slice(0, 160), url: url.href,
          });
        }
      } finally {
        page.refresh();
        setDropStatus('');
      }
    });
  }
  React.useEffect(()=>{if(links && search && page.next && !page.loading && !page.error) page.more();},[links,search,page.next,page.loading,page.error]);
  const matchingLinks=links ? page.items.filter(n=>[n.name,n.url,n.description].join(' ').toLowerCase().includes(search.trim().toLowerCase()))
    .sort((a,b)=>Number(stars.includes(b.id))-Number(stars.includes(a.id))) : [];
  if (!links)
    return (
      <div className={'page files-page' + (dragging ? ' drop-target' : '')}
        onDragOver={e => {
          if (acceptsDrop(e.dataTransfer)) {
            e.preventDefault();
            e.dataTransfer.dropEffect = job.busy ? 'none' : 'copy';
            setDragging(true);
          }
        }}
        onDragLeave={e => { if (!e.currentTarget.contains(e.relatedTarget)) setDragging(false); }}
        onDrop={drop}>
        <div className="page-head">
          <h1>{names[area]}</h1>
          {(canUpload || (area === 'docs' && canLink)) && <small role="status">
            {dropStatus || (area === 'drive' ? 'Drop files here or onto a folder' : 'Drop ' + (canUpload && canLink ? 'files or links' : canUpload ? 'files' : 'links') + ' here')}
          </small>}
        </div>
        {invitation?.kind==='file' && !sharing && <FileViewer api={api} file={{...invitation,id:invitation.file}} close={()=>setInvitation(null)} onShare={()=>share(invitation)}/>}
        {invitation?.kind==='link' && <Modal title={invitation.name} subtitle="Shared with you" onClose={()=>setInvitation(null)}>
          <footer><Btn kind="primary" onClick={()=>{openLink(invitation.url);setInvitation(null);}}>Open link</Btn></footer></Modal>}
        {sharing && <ShareFile {...{api,me,members}} item={sharing} close={()=>share(null)} manage={canEdit || (canUpload && sharing.by===me.id && !sharing.independent) ? ()=>{
          setPermission(sharing);share(null);setInvitation(null);
        } : null}/>}
        <FileBrowser
          drive={area === "drive"} {...{api,area,shareReference,openReference}}
          name={names[area]}
          uid={me.id}
          path={folders}
          roots={roots.data || []}
          loadFolder={(id, show) => job.run(async () => show(await api.command('library.shared',{id})))}
          dropFiles={canUpload ? drop : null}
          canMove={n => canEdit || (area === 'drive' && canUpload && n.kind !== 'folder' && n.by === me.id)}
          relocate={(item, target, topLevel=false) => job.run(async () => {
            await api.command('library.move',{id:item.id,rev:item.rev || 0,folder:target,topLevel});
            if (folders.some(f => f.id === item.id)) path([]);
            refresh();
          })}
          navigate={(p) => {
            path(p);
            find('');
          }}
          search={search}
          onSearch={find}
          items={page.items}
          page={page}
          permissions={setPermission}
          canManage={(n) =>
            canEdit ||
            (canUpload && n.by === me.id && n.kind === 'file' && !n.independent)
          }
          edit={canEdit ? edit : null}
          move={setMoving}
          remove={n => { job.setError(''); confirm(n); }}
          canRemove={n => canEdit || (n.by === me.id && (n.kind === 'file' ? canUpload : n.kind === 'link' && canLink))}
          download={n=>job.run(()=>saveFile(api,n.file,n.name))}
          open={(n,parents) =>
            job.run(async () => {
              if (n.kind === 'folder') {
                path([...(parents || (search ? await containingFolders(api,area,n) : folders)), n]);
                find('');
              } else if (n.kind === 'link') await openLink(n.url);
              else if (n.ready) setInvitation(n);
              else edit(n);
            })
          }
          tools={
            <>
              {canUpload && (
                <Btn kind="primary" icon={Plus} onClick={() => create('file')}>
                  Upload file
                </Btn>
              )}
              {(canLink || canEdit) && (
                <>
                  {canEdit && (
                    <Btn icon={Folder} onClick={() => create('folder')}>New folder</Btn>
                  )}
                  {canEdit && area === 'drive' && (
                    <Btn icon={Folder} onClick={() => create('folder',{folder:'',topLevel:true})}>
                      New top-level folder
                    </Btn>
                  )}
                  {canLink && (
                    <Btn icon={Link2} onClick={() => create('link')}>
                      New link
                    </Btn>
                  )}
                </>
              )}
            </>
          }
        />
        {!remove && <ErrorText error={job.error || roots.error} />}
        {remove && <Modal title={'Delete ' + remove.name + '?'} onClose={() => !job.busy && confirm(null)}>
          <div className="form-body">
            <p>{area === 'drive' && remove.kind === 'folder'
              ? 'This permanently deletes the folder and every file, link and subfolder inside it for everyone.'
              : 'This removes the ' + remove.kind + ' from ' + names[area] + ' for everyone who can access it.'}</p>
            <ErrorText error={job.error} />
          </div>
          <footer>
            <Btn disabled={job.busy} onClick={() => confirm(null)}>Cancel</Btn>
            <Btn kind="danger" disabled={job.busy} onClick={() => job.run(async () => {
              await api.command('library.remove', { id: remove.id, rev: remove.rev ?? 0,
                recursive:area === 'drive' && remove.kind === 'folder' });
              if (folders.some(f => f.id === remove.id)) path([]);
              confirm(null);
              refresh();
            })}>Delete {remove.kind}</Btn>
          </footer>
        </Modal>}
        {editing !== undefined && (
          <Editor
            {...{ api, area, folder, scope, members, kind }}
            folder={destination?.folder ?? folder}
            dropped={destination?.files}
            topLevel={destination?.topLevel}
            initial={editing}
            canManage={canEdit}
            onClose={() => {edit(undefined);setDestination(null);refresh();}}
            saved={finish}
          />
        )}
        {permission && (
          <Permissions
            {...{ api, me, members }}
            item={permission}
            allowIndependent={canEdit}
            close={() => setPermission(null)}
            saved={finish}
          />
        )}
        {moving && (
          <MoveItem
            api={api}
            item={moving}
            close={() => setMoving(null)}
            saved={finish}
          />
        )}
      </div>
    );
  return (
    <div className="page">
      <div className="page-head">
        <h1>Apps &amp; links</h1>
        {(scope === 'personal' ||
          mayContribute(contributions, 'links', me)) && (
          <Btn kind="primary" icon={Plus} onClick={() => edit(null)}>
            Add link
          </Btn>
        )}
      </div>
      <Tabs
        values={[
          ['company', 'Company'],
          ['personal', 'Personal'],
        ]}
        value={scope}
        onChange={(s) => {
          setScope(s);
          sessionStorage.setItem('monexus.links.' + me.id, s);
        }}
      />
      <div className="launcher-tools"><label className="browser-search"><Search size={16}/><input type="search" aria-label="Find apps and links"
        placeholder="Search names, repos or domains…" value={search} onChange={e=>find(e.target.value)}/></label>
        <Btn icon={Github} onClick={()=>openLink('https://github.com/')}>GitHub</Btn>
        <Btn icon={MessageCircle} onClick={()=>openLink('https://chatgpt.com/')}>ChatGPT</Btn></div>
      <div><div className="launch-grid">{matchingLinks.map(n=>{
        const {host,route,Icon}=linkInfo(n.url);
        return <article className="launch-card" key={n.id}>
          <div className="section-line"><span className="resource-icon"><Icon size={22}/></span>
            <IconButton icon={Star} label={(stars.includes(n.id)?'Unpin ':'Pin ')+n.name} aria-pressed={stars.includes(n.id)} onClick={()=>{
              const next=stars.includes(n.id)?stars.filter(id=>id!==n.id):[n.id,...stars];setStars(next);localStorage.setItem('monexus.starredLinks.'+me.id,JSON.stringify(next));
            }}/></div>
          <button className="resource-name" onClick={()=>job.run(()=>openLink(n.url))}><small>{host}</small><strong>{n.name}</strong>
            {route && <small>{route}</small>}{n.description && <span>{n.description}</span>}</button>
          <div className="row"><Btn icon={ExternalLink} onClick={()=>job.run(()=>openLink(n.url))}>Open</Btn>
            {canEdit && <><IconButton icon={Settings2} label={'Edit '+n.name} onClick={()=>edit(n)}/>
              <IconButton icon={Trash2} label={'Remove '+n.name} onClick={()=>confirm(n)}/></>}</div>
        </article>;
      })}</div>
        {!matchingLinks.length && !page.loading && <Empty>{search?'No matching apps or links.':'No links in this collection.'}</Empty>}
        <More page={page} />
        <ErrorText error={job.error} />
      </div>
      {editing !== undefined && (
        <Editor
          {...{ api, area, folder, scope, members }}
          canManage={canEdit}
          initial={editing}
          onClose={() => edit(undefined)}
          saved={() => {
            edit(undefined);
            page.refresh();
          }}
        />
      )}
      {remove && (
        <Modal
          title={'Remove ' + remove.name + '?'}
          onClose={() => confirm(null)}
        >
          <footer>
            <Btn onClick={() => confirm(null)}>Cancel</Btn>
            <Btn
              onClick={() =>
                job.run(async () => {
                  await api.command('links.remove', { id: remove.id, scope });
                  confirm(null);
                  page.refresh();
                })
              }
            >
              Remove link
            </Btn>
          </footer>
        </Modal>
      )}
    </div>
  );
}
