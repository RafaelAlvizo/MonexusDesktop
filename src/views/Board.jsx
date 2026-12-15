import { createPortal } from 'react-dom';
import { useTicketDrag } from '../ticketDrag.mjs';
import { workspaceLink } from '../workspaceLinks.mjs';
import { quickMenu } from '../Navigation.jsx';
import { DescriptionText } from './DescriptionField.jsx';
import React, { lazy, Suspense, useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  PanelsTopLeft,
  Columns3,
  List,
  Settings2,
  Plus,
  Search,
  SlidersHorizontal,
  Clock3,
  Flag,
  ChevronDown,
  FolderClosed,
  UsersRound,
  Signal,
  GripVertical,
  Trash2,
  ArrowRight,
} from 'lucide-react';
import {
  allows,
  level,
  isAdmin,
  ticketKey, ticketAssignees, ticketFieldValue,
  fieldText,
  empty,
  newId,
} from '../../functions/core/model.mjs';
import {
  Avatar,
  Btn,
  IconButton, Modal,
  Empty,
  ErrorText,
  humanError,
  useJob,
} from '../ui.jsx';
import Sprints from "./Sprints.jsx";
const Ticket = lazy(() => import('./Ticket.jsx')),
  Config = lazy(() => import('./BoardConfig.jsx'));
function TicketCard({ t, board, members, open, menu, marker, start, floating }) {
  const fields = board.fields.filter(
      (f) => f.enabled && f.card && !empty(t.values[f.key]),
    ),
    has = (k) => fields.some((f) => f.key === k);
  const assignees = ticketAssignees(t);
  return (
    <button
      type="button"
      className={'ticket-card' + (marker?.id === t.id ? ' drop-' + marker.side : '')}
      data-ticket={t.id} data-movable={!!start || undefined} onContextMenu={menu && (e => menu(e,t))}
      onDragStart={e=>e.preventDefault()} onPointerDown={start && (e=>start(e,t))}
      tabIndex={floating ? -1 : undefined}
      onClick={open && (() => open(t))}
    >
      <div className="card-top">
        <span className="key">{ticketKey(board, t)}</span>
        {has('priority') && (
          <span className={'priority ' + t.values.priority}>
            <i />
            {fieldText(
              fields.find((f) => f.key === 'priority'),
              t.values.priority,
            )}
          </span>
        )}
      </div>
      <h3>{t.values.title}</h3>
      <div className="card-tags">
        {board.features.sprints && t.sprint && <span className="chip sprint-chip">{board.sprints?.find(s=>s.id===t.sprint)?.name}</span>}
        {fields
          .filter(
            (f) =>
              !['title', 'assignee', 'estimate', 'priority'].includes(f.key),
          )
          .map((f) => (
            <span
              className={
                'chip ' +
                (f.key === 'type' ? 'type-' + t.values.type : 'neutral')
              }
              key={f.key}
              title={f.label}
            >
              {fieldText(f, t.values[f.key], members)}
            </span>
          ))}
      </div>
      {(has('assignee') || has('estimate')) && (
        <div className="card-bottom">
          {has('assignee') ? (
            <span className="card-assignees">{assignees.map(uid => {
              const person = members.find(m => m.id === uid);
              return <span key={uid} className="card-person" title={person?.name || 'Former member'}>
                <Avatar person={person} small />{person?.name.split(' ')[0] || 'Former member'}
              </span>;
            })}</span>
          ) : (
            <span />
          )}
          {has('estimate') && (
            <span className="hours">
              <Clock3 size={12} />
              {t.values.estimate}h
            </span>
          )}
        </div>
      )}
    </button>
  );
}
function PossibleTickets({ api, board, search }) {
  const job = useJob();
  const [draftId, setDraftId] = useState(() => newId('idea'));
  const [ideas, setIdeas] = useState([]);
  const [limit, setLimit] = useState(80);
  const [more, setMore] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => api.watchIdeas(board, limit, (rows, hasMore) => {
    setIdeas(rows);
    setMore(hasMore);
    setError('');
  }, e => { setIdeas([]); setError(humanError(e)); }), [api, board, limit]);
  const [title, setTitle] = useState('');
  return <section className="lane idea-lane">
    <header><i className="dot gold" /><h2>Possible tickets</h2></header>
    <form className="row" onSubmit={e => {
      e.preventDefault();
      if (title.trim()) job.run(async () => {
        await api.command('ideas.add', { board, id: draftId, title: title.trim() });
        setDraftId(newId('idea'));
        setTitle('');
      });
    }}>
      <input aria-label="Possible ticket title" placeholder="Add a title…" maxLength={200}
        value={title} disabled={job.busy} onChange={e => setTitle(e.target.value)} />
      <button className="btn" disabled={job.busy || !title.trim()}>Add</button>
    </form>
    <div className="lane-cards">
      {ideas.filter(idea => idea.title.toLowerCase().includes(search.toLowerCase())).map(idea =>
        <div className="idea-row" key={idea.id}><span>{idea.title}</span>
          <IconButton icon={Trash2} label={'Remove ' + idea.title} disabled={job.busy}
            onClick={() => job.run(() => api.command('ideas.remove', { board, id: idea.id }))} />
        </div>)}
      {more && <Btn onClick={() => setLimit(n => n + 80)}>Load more titles</Btn>}
      <ErrorText error={error || job.error} />
    </div>
  </section>;
}
export default function Board({
  api,
  board,
  me,
  members,
  choose,
  newBoard,
  consumeNew,
  jump,
  clearJump,
  tell,
  onProfile, shareReference,
}) {
  const [pending,setPending]=useState(null), boardElement=useRef(null), positions=useRef(new Map());
  const [deleting, setDeleting] = useState(null);
  const deletion = useJob();
  function ticketMenu(e,t) {
    quickMenu(e, [
      {label:'Open ticket',run:()=>edit({t})},
      {label:'Share in chat',run:()=>shareReference(workspaceLink('ticket',[board.id,t.id],ticketKey(board,t)))},
      {label:'Copy ticket ID',run:()=>navigator.clipboard.writeText(ticketKey(board,t))},
      isAdmin(me) && {label:'Delete ticket',run:()=>setDeleting({board:board.id,t})},
    ]);
  }
  const [sprintFilter, selectSprint] = useState('');
  const planning = board?.features?.sprints;
  const [backlog, showBacklog] = useState(false);
  const [viewers, setViewers] = useState([]);
  useEffect(
    () => board && api.boardPresence(board.id, setViewers, tell),
    [api, board?.id],
  );
  const [tickets, setTickets] = useState([]),
    [limit, setLimit] = useState(80),
    [mode, setMode] = useState(board?.page?.view || 'board'),
    [search, setSearch] = useState(''),
    [priority, setPriority] = useState(''),
    [person, setPerson] = useState(''),
    [due, setDue] = useState(''),
    [fields, setFields] = useState({}),
    [filter, filters] = useState(false),
    [config, setConfig] = useState(''),
    [ticket, edit] = useState(null),
    [err, error] = useState('');
  useEffect(() => {
    if (newBoard) {
      setConfig('new');
      consumeNew();
    }
  }, [newBoard]);
  useEffect(() => {
    if (!board) return;
    return api.watchBoard(
      board.id,
      limit,
      rows=>{setTickets(rows);setPending(p=>p && !rows.some(t=>t.id===p.id && t.rev>p.rev) ? p : null);},
      (e) => {
        setTickets([]);
        error(humanError(e));
      },
      backlog && isAdmin(me)
        ? ['backlog']
        : board.columns.filter((c) => c.id !== 'backlog').map((c) => c.id),
      board.placedCounts,
    );
  }, [api, board?.id, board?.rev, JSON.stringify(board?.placedCounts), limit, backlog, me?.role]);
  useEffect(() => {
    if (
      board &&
      tickets.length &&
      !performance.getEntriesByName('workspace-board-ready').length
    )
      performance.mark('workspace-board-ready');
  }, [board, tickets.length]);
  useEffect(() => {
    let alive = true;
    if (jump && board) {
      api
        .command('ticket.detail', { board: board.id, ticket: jump })
        .then((t) => {
          if (alive) edit({ t });
        })
        .catch(tell)
        .finally(() => {
          if (alive) clearJump();
        });
    }
    return () => {
      alive = false;
    };
  }, [api, jump, board?.id]);
  useEffect(() => setMode(board?.page?.view || 'board'), [board?.page?.view]);
  const role = board && level(board, me),
    canMove = board && allows(role, board.policy.move),
    canCreate = board && allows(role, board.policy.create);
  const today=new Date();
  const day = d => [d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-');
  const week=new Date(today);week.setDate(week.getDate()+7);
  useEffect(() => {
    const enabled = new Set(
      (board?.fields || []).filter((f) => f.enabled).map((f) => f.key),
    );
    if (!enabled.has('priority')) setPriority('');
    if (!enabled.has('assignee')) setPerson('');
    if (!enabled.has('due')) setDue('');
    setFields((old) =>
      Object.fromEntries(
        Object.entries(old).filter(([key]) => enabled.has(key)),
      ),
    );
  }, [board?.rev]);
  const sprint = planning && !backlog ? sprintFilter : '';
  const filtering=!!(sprint || priority || person || due || Object.values(fields).some(Boolean));
  let ordered=tickets;
  if(pending) {
    const source=tickets.find(t=>t.id===pending.id);
    if(source && source.rev===pending.rev) {
      ordered=tickets.filter(t=>t.id!==pending.id);
      const anchor=ordered.findIndex(t=>t.id===pending.anchor);
      ordered.splice(anchor<0?ordered.length:anchor+Number(pending.side==='after'),0,{...source,column:pending.col});
    }
  }
  useLayoutEffect(()=>{
    const previous=positions.current,next=new Map();
    const reduced=window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    for(const el of boardElement.current?.querySelectorAll('[data-ticket]') || []) {
      const id=el.dataset.ticket,rect=el.getBoundingClientRect(),old=previous.get(id);
      next.set(id,rect);
      if(!reduced && old && (old.left!==rect.left || old.top!==rect.top))
        el.animate([{transform:'translate('+(old.left-rect.left)+'px,'+(old.top-rect.top)+'px)'},{transform:'none'}],
          {duration:160,easing:'ease-out'});
    }
    positions.current=next;
  },[tickets,pending]);
  const visible = ordered.filter(
    (t) =>
      (t.column === 'backlog') === (backlog && isAdmin(me)) &&
      Object.entries(fields).every(
        ([key, value]) =>
          !value ||
          (Array.isArray(t.values[key])
            ? t.values[key].includes(value)
            : t.values[key] === value),
      ) &&
      (!sprint || (sprint === '*' ? !t.sprint : t.sprint === sprint)) &&
      (!priority || t.values.priority === priority) &&
      (!due ||
        (due === 'unset'
          ? !t.values.due
          : t.values.due &&
            (due === 'late'
              ? t.values.due < day(today)
              : t.values.due >= day(today) && t.values.due <= day(week)))) &&
      (!person ||
        (person === '_unassigned'
          ? ticketAssignees(t).length === 0
          : ticketAssignees(t).includes(person))) &&
      (!search ||
        [
          ticketKey(board, t),
          ...board.fields
            .filter((f) => f.enabled)
            .map((f) => fieldText(f, ticketFieldValue(t,f), members)),
        ]
          .join(' ')
          .toLowerCase()
          .includes(search.toLowerCase())),
  );
  const backlogStage = board?.columns.find((c) => c.id === 'backlog') || {
    id: 'backlog',
    name: 'Backlog',
    color: 'slate',
  };
  const stages =
    backlog && isAdmin(me)
      ? [backlogStage]
      : (board?.columns || []).filter((c) => c.id !== 'backlog');
  const total = stages.reduce((n, c) => n + (board?.counts?.[c.id] || 0), 0),
    people = members.filter((m) => m.active && board?.memberIds.includes(m.id));
  const move = async (t, col, anchor, side, position) => {
    if (!t || anchor === t.id || !canMove) return;
    if (!anchor) {
      anchor = visible.filter(item => item.column === col).at(-1)?.id;
      side = 'after';
      if (t.column === col && (!anchor || anchor === t.id)) return;
    }
    if(position)positions.current.set(t.id,position);
    const placement={id:t.id,rev:t.rev,col,anchor,side};setPending(placement);
    try {
      await api.command('ticket.save', {
        board: board.id,
        id: t.id,
        rev: t.rev,
        column: col,
        ...(anchor && { [side]: anchor }),
      });
    } catch (e) {
      setPending(p=>p===placement?null:p);tell(e);
    }
  };
  const drag=useTicketDrag(boardElement,move,board?.id,canMove && (mode==='board' || backlog));
  return (
    <>
      {board ? (
        <div
          className={
            'board-page' + (board.page?.compact ? ' compact-board' : '')
          }
          style={
            board.page?.tint
              ? {
                  '--header-tint': {
                    green: '#50a876',
                    blue: '#438fd2',
                    rose: '#ca6782',
                    gold: '#cda644',
                    violet: '#9571ce',
                    teal: '#3caba2',
                    slate: '#8793a2',
                    orange: '#d18c50',
                  }[board.color],
                }
              : undefined
          }
        >
          <div className="board-heading">
            <div>
              <div className="eyebrow">
                <FolderClosed size={12} />
                {board.project}
              </div>
              <h1>{board.name}</h1>
              {board.page?.description !== false && board.description && (
                <DescriptionText value={board.description}/>
              )}
            </div>
            <div className="board-actions">
              {isAdmin(me) && (
                <Btn
                  aria-pressed={backlog}
                  onClick={() => {
                    showBacklog(!backlog);
                    edit(null);
                  }}
                >
                  {backlog ? 'Return to board' : 'Private backlog'}
                </Btn>
              )}
              {role === 'admin' && (
                <Btn icon={Settings2} onClick={() => setConfig('edit')}>
                  Board settings
                </Btn>
              )}
              {canCreate && (
                <Btn
                  kind="primary"
                  icon={Plus}
                  onClick={() => edit({ column: stages[0]?.id })}
                >
                  New ticket
                </Btn>
              )}
            </div>
          </div>
          <div className="board-meta">
            <div
              className="board-here"
              aria-label="Currently viewing this board"
            >
              <Signal size={15} />
              <strong>Here now</strong>
              {viewers.map((uid) => {
                const m = members.find((p) => p.id === uid);
                return (
                  m && (
                    <button className="person-link row" key={uid} onClick={() => onProfile(m)}>
                      <Avatar person={m} small />
                      {m.name}
                    </button>
                  )
                );
              })}
            </div>

            <span>
              {people.length} member{people.length !== 1 ? 's' : ''}
            </span>
            <i />
            <span>
              {total} ticket{total !== 1 ? 's' : ''}
            </span>
          </div>
          {planning && !backlog && <Sprints {...{board,role,api,sprint,selectSprint}} today={day(today)} />}
          <div className="board-toolbar">
            {!(backlog && isAdmin(me)) && <div className="view-switch">
              <button
                className={mode === 'board' ? 'on' : ''}
                onClick={() => setMode('board')}
              >
                <Columns3 size={15} />
                Board
              </button>
              <button
                className={mode === 'list' ? 'on' : ''}
                onClick={() => setMode('list')}
              >
                <List size={16} />
                List
              </button>
            </div>}
            <div className="tools">
              <label className="search">
                <Search size={15} />
                <input
                  aria-label="Search tickets"
                  placeholder={
                    total > tickets.length
                      ? 'Search loaded tickets…'
                      : 'Search tickets…'
                  }
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                />
              </label>
              <button
                className={'btn ' + (filtering ? 'tinted' : '')}
                onClick={() => filters(!filter)}
              >
                <SlidersHorizontal size={15} />
                Filter{filtering && ' •'}
              </button>
            </div>
          </div>
          {filter && (
            <div className="filter-row">
              {board.fields.some((f) => f.enabled && f.key === 'priority') && (
                <label>
                  Priority{' '}
                  <select
                    value={priority}
                    onChange={(e) => setPriority(e.target.value)}
                  >
                    <option value="">All priorities</option>
                    {board.fields
                      .find((f) => f.key === 'priority')
                      ?.options.map((o) => (
                        <option key={o.id} value={o.id}>
                          {o.label}
                        </option>
                      ))}
                  </select>
                </label>
              )}
              {board.fields.some((f) => f.enabled && f.key === 'assignee') && (
                <label>
                  Assignee{' '}
                  <select
                    value={person}
                    onChange={(e) => setPerson(e.target.value)}
                  >
                    <option value="">All members</option>
                    <option value="_unassigned">Unassigned</option>
                    {people.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.name}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              {board.fields.some((f) => f.enabled && f.key === 'due') && (
                <label>
                  Due date
                  <select value={due} onChange={(e) => setDue(e.target.value)}>
                    <option value="">Any date</option>
                    <option value="late">Overdue</option>
                    <option value="week">Next seven days</option>
                    <option value="unset">No due date</option>
                  </select>
                </label>
              )}
              {board.fields
                .filter(
                  (f) =>
                    f.enabled && f.key !== 'priority' && f.options?.length > 0,
                )
                .map((f) => (
                  <label key={f.key}>
                    {f.label}
                    <select
                      aria-label={f.label}
                      value={fields[f.key] || ''}
                      onChange={(e) =>
                        setFields({ ...fields, [f.key]: e.target.value })
                      }
                    >
                      <option value="">All</option>
                      {f.options.map((o) => (
                        <option key={o.id} value={o.id}>
                          {o.label}
                        </option>
                      ))}
                    </select>
                  </label>
                ))}
              <button
                className="text-btn"
                onClick={() => {
                  setDue('');
                  selectSprint('');
                  setFields({});
                  setPerson('');
                  setPriority('');
                }}
              >
                Clear filters
              </button>
            </div>
          )}
          <ErrorText error={err} />
          {mode === 'board' || (backlog && isAdmin(me)) ? (
            <div ref={boardElement} className={'kanban' + (drag.card ? ' moving' : '') + (backlog && isAdmin(me) ? ' backlog-lanes' : '')}>
              {drag.card && createPortal(<div ref={drag.overlay} className={'moving-ticket'+(board.page?.compact?' compact-board':'')}
                aria-hidden="true" style={{width:drag.card.width,left:drag.card.left,top:drag.card.top,transform:drag.card.transform}}>
                <TicketCard t={drag.card.t} {...{board,members}} floating/>
              </div>,document.body)}
              {stages.map((col) => {
                const items = visible.filter((t) => t.column === col.id);
                return (
                  <section
                    key={col.id}
                    data-column={col.id}
                    className={'lane ' + (drag.target?.col === col.id ? 'dragging' : '')}
                  >
                    <header>
                      <i className={'dot ' + col.color} />
                      <h2>{col.name}</h2>
                      <span className="count">
                        {search || filtering
                          ? items.length
                          : board.counts[col.id] || 0}
                      </span>
                      {canCreate && (
                        <IconButton
                          label={'Add ticket to ' + col.name}
                          icon={Plus}
                          onClick={() => edit({ column: col.id })}
                        />
                      )}
                    </header>
                    <div className="lane-cards">
                      {items.map((t) => drag.card?.t.id===t.id ? <div key={t.id} data-origin={t.id} aria-hidden="true" style={{height:drag.card.height,flex:"none"}}/> : (
                        <TicketCard
                          key={t.id}
                          {...{t,board,members}} start={canMove ? drag.start : null} marker={drag.target} menu={ticketMenu}
                          open={(t) => edit({ t })}
                        />
                      ))}
                      {!items.length && (
                        <div className="empty-lane">
                          {search || filtering ? 'No matches' : 'No tickets'}
                        </div>
                      )}
                    </div>
                  </section>
                );
              })}
              {backlog && isAdmin(me) && <PossibleTickets api={api} board={board.id} search={search} />}
            </div>
          ) : (
            <div className="list-wrap">
              <table>
                <thead>
                  <tr>
                    <th>Ticket</th>
                    <th>Column</th>
                    {planning && <th>Sprint</th>}
                    {board.fields
                      .filter((f) => f.key !== 'title' && f.enabled && f.card)
                      .map((f) => (
                        <th key={f.key}>{f.label}</th>
                      ))}
                  </tr>
                </thead>
                <tbody>
                  {visible.map((t) => (
                    <tr key={t.id} onContextMenu={e => ticketMenu(e,t)}>
                      <td>
                        <button
                          className="table-ticket"
                          onClick={() => edit({ t })}
                        >
                          <span className="key">{ticketKey(board, t)}</span>
                          {t.values.title}
                        </button>
                      </td>
                      <td>{stages.find((c) => c.id === t.column)?.name}</td>
                      {planning && <td>{board.sprints?.find(s=>s.id===t.sprint)?.name || '—'}</td>}
                      {board.fields
                        .filter((f) => f.key !== 'title' && f.enabled && f.card)
                        .map((f) => (
                          <td key={f.key}>
                            {fieldText(f, ticketFieldValue(t,f), members) || '—'}
                          </td>
                        ))}
                    </tr>
                  ))}
                </tbody>
              </table>
              {!visible.length && <Empty>No tickets match this view.</Empty>}
            </div>
          )}
          {tickets.length < total && (
            <div className="load-board">
              <Btn onClick={() => setLimit((n) => n + 80)}>
                Load more tickets ({tickets.length} of {total})
              </Btn>
            </div>
          )}
        </div>
      ) : (
        <div className="page">
          <h1>Project boards</h1>
          <Empty>
            {isAdmin(me)
              ? 'Create your first project board.'
              : 'An admin can assign you to a board.'}
          </Empty>
          {isAdmin(me) && (
            <Btn icon={Plus} kind="primary" onClick={() => setConfig('new')}>
              Create board
            </Btn>
          )}
        </div>
      )}
      <Suspense fallback={null}>
        {deleting && <Modal title="Delete ticket?" onClose={() => !deletion.busy && setDeleting(null)}>
        <div className="form-body"><p>Delete "{deleting.t.values.title}" and its attachments from this board?</p><ErrorText error={deletion.error}/></div>
        <footer><Btn autoFocus onClick={() => setDeleting(null)} disabled={deletion.busy}>Cancel</Btn>
        <Btn kind="danger" disabled={deletion.busy} onClick={() => deletion.run(async () => {
          await api.command('ticket.delete',{board:deleting.board,ticket:deleting.t.id,rev:deleting.t.rev});
          setDeleting(null); tell('Ticket deleted.');
        })}>Delete ticket</Btn></footer>
      </Modal>}
      {config && (
          <Config
            {...{ api, me, members, board: config === 'new' ? null : board }}
            onClose={() => setConfig('')}
            onDeleted={() => {
              setConfig('');
              choose('');
              tell('Board deleted.');
            }}
            onSaved={(k) => {
              setConfig('');
              choose(k);
              tell('Board saved.');
            }}
          />
        )}
        {ticket && board && (
          <Ticket
            {...{ api, board, members, me, tickets, shareReference }}
            initial={ticket.t}
            defaultSprint={ticket.t ? '' : board.sprints?.find(s => s.id===sprint && !s.closedAt)?.id}
            column={ticket.column}
            onClose={() => edit(null)}
            onOpen={(t) => edit({ t })}
            tell={tell}
            key={ticket.t?.id || 'new'}
          />
        )}
      </Suspense>
    </>
  );
}
