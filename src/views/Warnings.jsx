import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AlertTriangle, RefreshCw } from 'lucide-react';
import { Btn, IconButton, Label, Modal, ErrorText, useJob, useLoad, usePages, More } from '../ui.jsx';
import { newId } from '../../functions/core/model.mjs';
import { MemberSelect } from './TeamForm.jsx';
import { nativeAction } from '../native.mjs';

function MemberWarnings({ api, member, tell }) {
  const page = usePages(api, 'warning.history', { member: member.id });
  const [body, set] = useState(''),
    job = useJob(),
    key = useRef(newId('warning'));
  return (
    <div className="stack">
      {member.active && (
        <>
          <Label name="Private warning">
            <textarea
              maxLength={2000}
              disabled={job.busy}
              rows={4}
              value={body}
              placeholder="Describe what happened and what needs to change…"
              onChange={(e) => {
                key.current = newId('warning');
                set(e.target.value);
              }}
            />
          </Label>
          <div className="row wrap">
            <Btn
              kind="primary"
              icon={AlertTriangle}
              disabled={!body.trim() || job.busy}
              onClick={() =>
                job.run(async () => {
                  await api.command('warning.send', { member: member.id, body, id: key.current });
                  key.current = newId('warning');
                  set('');
                  page.refresh();
                  tell('Warning sent to ' + member.name + '.');
                })
              }
            >
              Send warning
            </Btn>
            <small>Only {member.name} and admins can see this.</small>
          </div>
          <ErrorText error={job.error} />
        </>
      )}
      <div className="section-line">
        <h3>Warning history</h3>
        <IconButton icon={RefreshCw} label="Refresh history" onClick={page.refresh} />
      </div>
      {page.items.map((w) => (
        <article className="report-version" key={w.id}>
          <strong>{w.name}</strong>
          <small>{new Date(w.at).toLocaleString()}</small>
          <p>{w.body}</p>
          <small>
            {w.acknowledged
              ? 'Acknowledged ' + new Date(w.acknowledged).toLocaleString()
              : 'Awaiting acknowledgment'}
          </small>
        </article>
      ))}
      {!page.loading && !page.items.length && <p className="muted">No warnings yet.</p>}
      <More page={page} />
    </div>
  );
}

export function WarningHistory({ api, members, me, tell }) {
  const [id, choose] = useState('');
  const selected = members.find((m) => m.id === id);
  return (
    <section className="stack team-form">
      <h2>Warnings</h2>
      <MemberSelect members={members.filter((m) => m.id !== me.id)} value={id} change={choose} />
      {selected && <MemberWarnings key={id} api={api} member={selected} tell={tell} />}
    </section>
  );
}

export function WarningPopup({ api, hidden, tell }) {
  const [id, set] = useState(''),
    job = useJob();
  useEffect(() => api.watchWarnings(set, (e) => tell(e.message)), [api]);
  const [snoozed, snooze] = useState('');
  useEffect(() => {
    if (!snoozed) return;
    const timer = setTimeout(() => snooze(''), 300000);
    return () => clearTimeout(timer);
  }, [snoozed]);
  const suppressed = hidden || snoozed === id;
  const pending = useLoad(() => (id ? api.command('warning.pending') : null), [api, id]);
  const warning = pending.data;
  useEffect(() => {
    if (!suppressed && id && warning?.id === id) nativeAction('restore');
  }, [suppressed, warning, id]);
  useEffect(() => {
    if (!pending.error) return;
    const timer = setTimeout(pending.refresh, 15000);
    return () => clearTimeout(timer);
  }, [pending.error]);
  if (suppressed || !id || warning?.id !== id) return null;
  return createPortal(
    <div className="eod-focus">
      <Modal title="Warning from your administrator" subtitle={warning.name} onClose={() => snooze(id)}>
        <div className="form-body scroll">
          <small>{new Date(warning.at).toLocaleString()}</small>
          <p className="warning-body">{warning.body}</p>
          <ErrorText error={job.error} />
        </div>
        <footer>
          <Btn disabled={job.busy} onClick={() => snooze(id)}>
            Remind me in 5 minutes
          </Btn>
          <Btn
            kind="primary"
            disabled={job.busy}
            onClick={() =>
              job.run(async () => {
                await api.command('warning.ack', { id });
              })
            }
          >
            Acknowledge
          </Btn>
        </footer>
      </Modal>
    </div>,
    document.body,
  );
}
