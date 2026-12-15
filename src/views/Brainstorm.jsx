import React, { useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react';
import {
  Lightbulb,
  Target,
  Bookmark,
  CheckCircle2,
  Minus,
  Maximize2,
  Minimize2,
  Download,
  MoreHorizontal,
} from 'lucide-react';
import { Btn, IconButton, ErrorText, Modal, saveBlob, useJob } from '../ui.jsx';
import { quickMenu } from '../Navigation.jsx';
import { meetingModerator, meetingEnded, newId } from '../../functions/core/model.mjs';
import { noteWriter } from '../brainstorm.mjs';

const types = {
  idea: ['Idea', Lightbulb],
  objective: ['Objective', Target],
  key: ['Key point', Bookmark],
  decision: ['Decision', CheckCircle2],
};
const blank = (kind = 'idea') => ({ id: newId('note'), kind, text: '', rev: 0 });

function useNotes(api, room) {
  const [board, setBoard] = useState(null),
    [error, fail] = useState(''),
    [attempt, retry] = useState(0);
  useEffect(
    () =>
      api.watchBrainstorm(
        room,
        (b) => {
          setBoard(b);
          fail('');
        },
        (e) => {
          setBoard(null);
          fail(e.message);
        },
      ),
    [api, room, attempt],
  );
  return {
    board,
    warning: error && (
      <div>
        <ErrorText error={error} />
        <Btn onClick={() => retry((n) => n + 1)}>Reconnect</Btn>
      </div>
    ),
  };
}

export function ConfirmRemoval({ title, detail, remove, close }) {
  const job = useJob();
  return (
    <Modal title={title + '?'} onClose={() => !job.busy && close()}>
      <div className="form-body">
        <p>{detail}</p>
        <ErrorText error={job.error} />
      </div>
      <footer>
        <Btn disabled={job.busy} onClick={close}>
          Cancel
        </Btn>
        <Btn
          kind="danger"
          disabled={job.busy}
          onClick={() =>
            job.run(async () => {
              await remove();
              close();
            })
          }
        >
          {title}
        </Btn>
      </footer>
    </Modal>
  );
}

function Cards({ api, me, m, session, entries, edit, editing, onDelete }) {
  const [target, setTarget] = useState(null),
    job = useJob();
  const menu = (e, n) =>
    quickMenu(e, [
      { label: 'Copy note', run: () => job.run(() => navigator.clipboard.writeText(n.text)) },
      edit && n.by === me.id && editing !== n.id && { label: 'Edit note', run: () => edit(n) },
      (n.by === me.id || meetingModerator(m, me)) && {
        label: 'Delete note',
        run: () => setTarget(n),
      },
    ]);
  return (
    <>
      <ErrorText error={job.error} />
      {entries.map((n) => {
        const [title, Icon] = types[n.kind] || types.idea;
        return (
          <article className={'brain-card ' + n.kind} key={n.id} onContextMenu={(e) => menu(e, n)}>
            <div>
              <b>
                <Icon size={14} />
                {title}
              </b>
              <span title={n.name}>{n.name}</span>
              <time>
                {new Date(n.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
              </time>
              <IconButton icon={MoreHorizontal} label="Note actions" onClick={(e) => menu(e, n)} />
            </div>
            <p>{n.text}</p>
          </article>
        );
      })}
      {target && (
        <ConfirmRemoval
          title="Delete note"
          detail={'This permanently removes ' + target.name + '’s note for everyone.'}
          close={() => setTarget(null)}
          remove={async () => {
            await api.command('brainstorm.delete', {
              room: m.id,
              session,
              id: target.id,
              rev: target.rev,
            });
            onDelete?.(target.id);
          }}
        />
      )}
    </>
  );
}

export function BrainstormPanel({ api, m, me, session, open, onCount, minimize, flushRef }) {
  const { board, warning } = useNotes(api, m.id);
  const [expanded, expand] = useState(false),
    [draft, setDraft] = useState(blank),
    [status, report] = useState({});
  const box = useRef(),
    list = useRef(),
    follow = useRef(true);
  const writer = useMemo(
    () =>
      noteWriter(
        (note) => api.command('brainstorm.save', { room: m.id, session, ...note }),
        report,
      ),
    [api, m.id, session],
  );
  useEffect(() => () => writer.dispose(), [writer]);
  useImperativeHandle(flushRef, () => writer.flush, [writer]);
  useEffect(() => {
    if (board) onCount(board.entries.length);
  }, [board?.entries.length, onCount]);
  useEffect(() => {
    if (open && list.current && follow.current) list.current.scrollTop = list.current.scrollHeight;
  }, [open, board, expanded]);
  function change(part) {
    const next = { ...draft, ...part };
    setDraft(next);
    writer.write({ id: next.id, rev: next.rev, kind: next.kind, text: next.text });
  }
  function start(note) {
    writer.reset();
    setDraft(note);
    box.current?.focus();
  }
  async function finish(next = blank(draft.kind)) {
    try {
      await writer.flush();
      start(next);
    } catch {
      /* Retry with the original draft. */
    }
  }
  if (!open) return null;
  return (
    <aside className={'brain-panel' + (expanded ? ' maximized' : '')} aria-label="Brainstorming">
      <div className="brain-head">
        <Lightbulb size={18} />
        <strong>Brainstorming</strong>
        <IconButton
          icon={expanded ? Minimize2 : Maximize2}
          label={expanded ? 'Restore panel' : 'Maximize panel'}
          onClick={() => expand(!expanded)}
        />
        <IconButton icon={Minus} label="Minimize panel" onClick={minimize} />
      </div>
      <div
        className="brain-list scroll"
        ref={list}
        onScroll={(e) => {
          const el = e.currentTarget;
          follow.current = el.scrollHeight - el.clientHeight - el.scrollTop < 70;
        }}
      >
        {warning}
        {board && !board.entries.length && (
          <div className="brain-empty">
            <Target size={27} />
            <h3>What do we want to achieve?</h3>
            <p>Start with an objective, then capture ideas, key points and decisions together.</p>
          </div>
        )}
        {board && (
          <Cards
            {...{ api, m, me, session }}
            entries={board.entries}
            edit={finish}
            editing={draft.id}
            onDelete={(id) => {
              if (id === draft.id) start(blank(draft.kind));
            }}
          />
        )}
      </div>
      <div className="brain-compose">
        <div>
          <select
            aria-label="Note type"
            value={draft.kind}
            onChange={(e) => change({ kind: e.target.value })}
          >
            {Object.entries(types).map(([k, [title]]) => (
              <option key={k} value={k}>
                {title}
              </option>
            ))}
          </select>
          <small role="status">
            {status.error
              ? 'Unsaved'
              : status.saving
                ? 'Saving…'
                : status.saved
                  ? 'Saved'
                  : 'Shared live'}
          </small>
        </div>
        <textarea
          ref={box}
          maxLength={4000}
          rows={3}
          aria-label="Shared note"
          value={draft.text}
          placeholder="Everyone sees what you type…"
          onChange={(e) => change({ text: e.target.value })}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
              e.preventDefault();
              finish();
            }
          }}
        />
        {status.error && (
          <div>
            <ErrorText error={status.error} />
            <Btn onClick={() => start(blank(draft.kind))}>Discard draft</Btn>
            <Btn onClick={() => finish()}>Retry</Btn>
          </div>
        )}
        <div>
          <small>
            {!draft.text.trim() && (status.saved || draft.rev)
              ? 'Use Delete note to remove shared text.'
              : 'Live as you type · Saved in Meetings'}
          </small>
          <Btn
            kind="primary"
            disabled={!draft.text.trim() || !!status.error}
            title="Finish note (Ctrl+Enter)"
            onClick={() => finish()}
          >
            Finish note
          </Btn>
        </div>
      </div>
    </aside>
  );
}

function download(m, board) {
  const text = [
    m.title,
    new Date(m.start).toLocaleString(),
    ...board.entries.map(
      (n) =>
        types[n.kind][0] + ' · ' + n.name + ' · ' + new Date(n.at).toLocaleString() + '\n' + n.text,
    ),
  ].join('\n\n');
  saveBlob(
    new Blob(['\uFEFF', text], { type: 'text/plain;charset=utf-8' }),
    'Brainstorming-' + new Date(m.start).toISOString().slice(0, 10) + '.txt',
  );
}
function Reader({ api, m, me, close }) {
  const { board, warning } = useNotes(api, m.id);
  return (
    <Modal wide title={m.title} subtitle="Brainstorming" onClose={close}>
      <div className="form-body scroll brain-list">
        {warning}
        {board ? (
          <Cards {...{ api, m, me }} entries={board.entries} />
        ) : (
          !warning && 'Opening notes…'
        )}
        {board && !board.entries.length && <p>All notes have been removed.</p>}
      </div>
      <footer>
        <Btn icon={Download} disabled={!board?.entries.length} onClick={() => download(m, board)}>
          Download .txt
        </Btn>
      </footer>
    </Modal>
  );
}
export function BrainstormArchive({ api, rooms, me, now }) {
  const [reading, read] = useState(null),
    [target, setTarget] = useState(null),
    job = useJob();
  const notes = rooms
    .filter((m) => m.brainstorm && !m.removed?.includes(me.id) && meetingEnded(m, now))
    .sort((a, b) => b.start - a.start);
  const menu = (e, m) =>
    quickMenu(e, [
      { label: 'Open notes', run: () => read(m) },
      {
        label: 'Download .txt',
        run: () =>
          job.run(async () => download(m, await api.command('brainstorm.get', { room: m.id }))),
      },
      meetingModerator(m, me) && {
        label: 'Delete notes',
        run: () =>
          job.run(async () => {
            const board = await api.command('brainstorm.get', { room: m.id });
            setTarget({ m, rev: board.rev, count: board.entries.length });
          }),
      },
    ]);
  return (
    <section className="agenda-panel transcript-archive" aria-label="Brainstorming notes">
      <h2>Brainstorming notes</h2>
      <ErrorText error={job.error} />
      {notes.map((m) => (
        <article key={m.id} className="agenda-item" onContextMenu={(e) => menu(e, m)}>
          <button className="transcript-open" type="button" onClick={() => read(m)}>
            <Lightbulb size={18} />
            <span>
              <strong>{m.title}</strong>
              <small>{new Date(m.start).toLocaleString()} · View notes</small>
            </span>
          </button>
          <IconButton
            icon={MoreHorizontal}
            label="Meeting note actions"
            onClick={(e) => menu(e, m)}
          />
        </article>
      ))}
      {!notes.length && (
        <div className="resource-empty">
          <Lightbulb />
          <h3>No brainstorming notes yet</h3>
          <p>Open Brainstorming in a call. Shared notes appear here when the meeting ends.</p>
        </div>
      )}
      {reading && <Reader {...{ api, me }} m={reading} close={() => read(null)} />}
      {target && (
        <ConfirmRemoval
          title="Delete notes"
          detail={
            'Permanently delete all notes (' +
            target.count +
            ') from “' +
            target.m.title +
            '” for everyone?'
          }
          close={() => setTarget(null)}
          remove={() => api.command('brainstorm.clear', { room: target.m.id, rev: target.rev })}
        />
      )}
    </section>
  );
}
