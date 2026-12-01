import React, { useEffect, useState } from 'react';
import {
  ArrowDown,
  ArrowRight,
  ArrowUp,
  CalendarDays,
  CalendarPlus,
  FileText,
  FolderClosed,
  Figma,
  Hash,
  History,
  LayoutGrid,
  MessageSquarePlus,
  NotebookPen,
  PanelsTopLeft,
  Pencil,
  Phone,
  Presentation,
  Users,
  Zap,
} from 'lucide-react';
import { Avatar, Btn, Check, ErrorText, Modal, useJob } from '../ui.jsx';
import { dashboardActions, dashboardDefaults, dashboardSections } from '../../functions/core/model.mjs';

const actionInfo = {
  message: ['New message', MessageSquarePlus],
  call: ['Start meeting', Phone],
  schedule: ['Schedule meeting', CalendarPlus],
  notes: ['Open notes', NotebookPen],
  drive: ['Open Drive', FolderClosed],
  directory: ['Browse boards', PanelsTopLeft],
  figma: ['Open Figma', Figma],
  canvas: ['Open whiteboards', Presentation],
  eod: ['EOD reports', FileText],
  calendar: ['Open calendar', CalendarDays],
};
const sectionInfo = {
  actions: ['Quick actions', Zap],
  recent: ['Recently opened', History],
  contacts: ['Frequent contacts', Users],
  channels: ['Frequent channels', Hash],
};
function toggle(list, key) {
  return list.includes(key) ? list.filter((item) => item !== key) : [...list, key];
}
function DashboardEditor({ api, value, people, channels, close }) {
  const [draft, change] = useState(() => ({ ...value })),
    [group, choose] = useState('sections'),
    [query, search] = useState(''),
    job = useJob();
  const options =
    group === 'sections'
      ? dashboardSections.map((id) => ({ id, name: sectionInfo[id][0] }))
      : group === 'actions'
        ? dashboardActions.map((id) => ({ id, name: actionInfo[id][0] }))
        : group === 'contacts'
          ? people
          : channels;
  const selected = draft[group],
    items = [
      ...selected.map((key) => options.find((i) => i.id === key)).filter(Boolean),
      ...options.filter((i) => !selected.includes(i.id)),
    ];
  const set = (list) => change((prev) => ({ ...prev, [group]: list }));
  function move(index, by) {
    const next = [...selected];
    [next[index], next[index + by]] = [next[index + by], next[index]];
    set(next);
  }
  return (
    <Modal title="Edit dashboard" onClose={close}>
      <div className="form-body stack">
        <label className="field">
          Customize
          <select
            value={group}
            onChange={(e) => {
              choose(e.target.value);
              search('');
            }}
          >
            <option value="sections">Visible sections and order</option>
            <option value="actions">Quick actions</option>
            <option value="contacts">Pinned contacts</option>
            <option value="channels">Pinned channels</option>
          </select>
        </label>
        {['contacts', 'channels'].includes(group) && (
          <input
            aria-label="Filter dashboard items"
            type="search"
            value={query}
            placeholder="Search"
            onChange={(e) => search(e.target.value)}
          />
        )}
        <div className="dashboard-edit-items">
          {items
            .filter((i) => i.name.toLowerCase().includes(query.toLowerCase()))
            .map((item) => {
              const index = selected.indexOf(item.id);
              return (
                <div key={item.id}>
                  <Check checked={index >= 0} onChange={() => set(toggle(selected, item.id))}>
                    {item.name}
                  </Check>
                  {index >= 0 && (
                    <span>
                      <button
                        type="button"
                        aria-label={'Move ' + item.name + ' up'}
                        disabled={!index}
                        onClick={() => move(index, -1)}
                      >
                        <ArrowUp size={15} />
                      </button>
                      <button
                        type="button"
                        aria-label={'Move ' + item.name + ' down'}
                        disabled={index === selected.length - 1}
                        onClick={() => move(index, 1)}
                      >
                        <ArrowDown size={15} />
                      </button>
                    </span>
                  )}
                </div>
              );
            })}
        </div>
        <ErrorText error={job.error} />
      </div>
      <footer>
        <Btn onClick={close}>Cancel</Btn>
        <Btn
          kind="primary"
          disabled={job.busy}
          onClick={() =>
            job.run(async () => {
              await api.command('dashboard.save', draft);
              close();
            })
          }
        >
          Save dashboard
        </Btn>
      </footer>
    </Modal>
  );
}
export default function Dashboard({ api, me, members, boards, channels, resources, open }) {
  const [savedLayout, setLayout] = useState(null),
    [activity, setActivity] = useState([]),
    [editing, edit] = useState(false),
    [error, fail] = useState('');
  useEffect(
    () =>
      api.watchDashboard(
        (v) => setLayout(v || dashboardDefaults),
        setActivity,
        (e) => fail(e.message),
      ),
    [api],
  );
  const layout = savedLayout || dashboardDefaults;
  const people = members.filter((p) => p.active && p.id !== me.id),
    groups = (channels || []).filter((c) => c.kind !== 'direct');
  function frequent(kind, pinned, list) {
    const ids = activity
      .filter((a) => a.kind === kind)
      .sort((a, b) => b.count - a.count || b.at - a.at)
      .map((a) => a.key);
    return [...new Set([...pinned, ...ids])]
      .map((id) => list.find((o) => o.id === id))
      .filter(Boolean)
      .slice(0, Math.max(5, pinned.length));
  }
  function details({ kind, key }) {
    if (kind === 'resource')
      return (
        resources.find((r) => r[0] === key)?.slice(1) ||
        (key === 'directory' ? ['Boards', PanelsTopLeft] : null)
      );
    if (kind === 'action') return actionInfo[key];
    const value = (kind === 'board' ? boards : kind === 'contact' ? people : groups).find(
      (o) => o.id === key,
    );
    return value
      ? [value.name, kind === 'board' ? PanelsTopLeft : kind === 'contact' ? Users : Hash]
      : null;
  }
  return (
    <div className="page dashboard-page">
      <header className="dashboard-heading">
        <div>
          <h1>Dashboard</h1>
          <p>
            {new Intl.DateTimeFormat(undefined, {
              weekday: 'long',
              month: 'long',
              day: 'numeric',
            }).format(new Date())}
          </p>
        </div>
        <Btn icon={Pencil} disabled={!savedLayout} onClick={() => edit(true)}>
          Edit dashboard
        </Btn>
      </header>
      <ErrorText error={error} />
      <div className="dashboard-grid">
        {layout.sections.map((section) => {
          const [label, Icon] = sectionInfo[section];
          let content;
          if (section === 'actions')
            content = (
              <div className="dashboard-actions">
                {layout.actions.map((key) => {
                  const [title, Symbol] = actionInfo[key];
                  return (
                    <button key={key} onClick={() => open('action', key)}>
                      <span>
                        <Symbol size={21} />
                      </span>
                      {title}
                    </button>
                  );
                })}
                {!layout.actions.length && <small>Choose shortcuts in Edit dashboard.</small>}
              </div>
            );
          if (section === 'recent') {
            const rows = activity
              .map((item) => [item, details(item)])
              .filter(([, d]) => d)
              .slice(0, 6);
            content = rows.length ? (
              rows.map(([item, [name, Symbol]]) => (
                <button
                  className="dashboard-row"
                  key={item.kind + item.key}
                  onClick={() => open(item.kind, item.key)}
                >
                  <Symbol size={17} />
                  <strong>{name}</strong>
                  <ArrowRight size={15} />
                </button>
              ))
            ) : (
              <p>Your recent actions and places will appear here.</p>
            );
          }
          if (section === 'contacts' || section === 'channels') {
            const contacts = section === 'contacts',
              kind = contacts ? 'contact' : 'channel',
              rows = frequent(kind, layout[section], contacts ? people : groups);
            content = rows.length ? (
              rows.map((item) => (
                <button className="dashboard-row" key={item.id} onClick={() => open(kind, item.id)}>
                  {contacts ? <Avatar person={item} small /> : <Hash size={18} />}
                  <strong>{item.name}</strong>
                  {layout[section].includes(item.id) && <small>Pinned</small>}
                </button>
              ))
            ) : !contacts && channels === null ? (
              <p>Loading channels…</p>
            ) : (
              <p>
                {contacts ? 'People you message' : 'Channels you open'} will appear here. You can also
                pin favorites.
              </p>
            );
          }
          return (
            <section className={'dashboard-card dashboard-' + section} key={section}>
              <h2>
                <Icon size={17} />
                {label}
              </h2>
              {content}
            </section>
          );
        })}
      </div>
      {!layout.sections.length && (
        <div className="resource-empty">
          <LayoutGrid />
          <p>Choose the sections you want in Edit dashboard.</p>
        </div>
      )}
      {editing && (
        <DashboardEditor
          {...{ api, people }}
          channels={groups}
          value={layout}
          close={() => edit(false)}
        />
      )}
    </div>
  );
}
