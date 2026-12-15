import React, { useState } from 'react';
import { Plus, ClipboardList, RefreshCw, Archive, Undo2, ArrowUp, ArrowDown } from 'lucide-react';
import { isAdmin, newId } from '../../functions/core/model.mjs';
import { Btn, IconButton, Label, ErrorText, Tabs, useJob, useLoad, useViewRefresh } from '../ui.jsx';

export function MemberSelect({ members, value, change }) {
  return (
    <Label name="Team member">
      <select value={value} onChange={(e) => change(e.target.value)}>
        <option value="">Choose a member…</option>
        {[...members]
          .sort((a, b) => a.name.localeCompare(b.name))
          .map((m) => (
            <option key={m.id} value={m.id}>
              {m.name} · {m.email}
              {m.active ? '' : ' (inactive)'}
            </option>
          ))}
      </select>
    </Label>
  );
}

function Questions({ api, data, saved }) {
  const [rows, set] = useState(data.questions),
    job = useJob();
  const patch = (i, change) => set(rows.map((q, n) => (n === i ? { ...q, ...change } : q)));
  function move(i, step) {
    const next = [...rows];
    next.splice(i + step, 0, ...next.splice(i, 1));
    set(next);
  }
  return (
    <section className="panel stack">
      <h2>Questions</h2>
      <p className="muted">
        Edit wording here. For a different question, hide the old one and add a new one. Hidden answers
        stay available to admins.
      </p>
      {rows.map((q, i) => (
        <div className="question-row" key={q.id}>
          <Label name={'Question ' + (i + 1) + (q.hidden ? ' · Hidden' : '')}>
            <input
              maxLength={500}
              disabled={job.busy}
              placeholder="What would help you this week?"
              value={q.label}
              onChange={(e) => patch(i, { label: e.target.value })}
            />
          </Label>
          <div className="row">
            <IconButton
              icon={ArrowUp}
              label="Move up"
              disabled={!i || job.busy}
              onClick={() => move(i, -1)}
            />
            <IconButton
              icon={ArrowDown}
              label="Move down"
              disabled={i === rows.length - 1 || job.busy}
              onClick={() => move(i, 1)}
            />
            {data.questions.some((old) => old.id === q.id) ? (
              <Btn
                icon={q.hidden ? Undo2 : Archive}
                disabled={job.busy}
                onClick={() => patch(i, { hidden: !q.hidden })}
              >
                {q.hidden ? 'Restore' : 'Hide'}
              </Btn>
            ) : (
              <Btn disabled={job.busy} onClick={() => set(rows.filter((row) => row !== q))}>
                Remove
              </Btn>
            )}
          </div>
        </div>
      ))}
      <ErrorText error={job.error} />
      <div className="row wrap">
        <Btn
          icon={Plus}
          disabled={rows.length >= 40 || job.busy}
          onClick={() => set([...rows, { id: newId('question'), label: '' }])}
        >
          Add question
        </Btn>
        <Btn
          kind="primary"
          disabled={job.busy || rows.some((q) => !q.label.trim())}
          onClick={() =>
            job.run(async () => {
              await api.command('form.configure', { rev: data.formRev, questions: rows });
              saved('Questions saved.');
            })
          }
        >
          Save questions
        </Btn>
      </div>
    </section>
  );
}

function Responses({ api, data, review, saved }) {
  const [draft, set] = useState({}),
    job = useJob();
  const answers = new Map(data.answers.map((a) => [a.id, a]));
  const questions = data.questions.filter((q) => (review ? answers.has(q.id) : !q.hidden));
  return (
    <section className="panel stack">
      <h2>{review ? 'Member answers' : 'My answers'}</h2>
      {!review && (
        <p className="muted">
          Answer any questions you like. Only you and workspace admins can read your answers. You can
          update them anytime.
        </p>
      )}
      {data.at && <small>Last saved {new Date(data.at).toLocaleString()}</small>}
      {!questions.length && (
        <p className="empty">{review ? 'No answers yet.' : 'There are no open questions yet.'}</p>
      )}
      {questions.map((q) => {
        const answer = answers.get(q.id);
        return review ? (
          <article className="report-version" key={q.id}>
            <strong>
              {answer.label}
              {q.hidden ? ' · Hidden' : ''}
            </strong>
            <p>{answer.text}</p>
          </article>
        ) : (
          <div key={q.id}>
            <Label name={q.label}>
              <textarea
                rows={3}
                placeholder="Optional"
                maxLength={4000}
                disabled={job.busy}
                value={draft[q.id] ?? answer?.text ?? ''}
                onChange={(e) => set({ ...draft, [q.id]: e.target.value })}
              />
            </Label>
            {answer && answer.label !== q.label && <small>Previously asked as “{answer.label}”</small>}
          </div>
        );
      })}
      <ErrorText error={job.error} />
      {!review && questions.length > 0 && (
        <div>
          <Btn
            kind="primary"
            disabled={job.busy || !Object.keys(draft).length}
            onClick={() =>
              job.run(async () => {
                await api.command('form.save', {
                  formRev: data.formRev,
                  rev: data.rev,
                  answers: Object.entries(draft).map(([id, text]) => ({ id, text })),
                });
                saved('Your answers were saved.');
              })
            }
          >
            Save answers
          </Btn>
        </div>
      )}
    </section>
  );
}

export default function TeamForm({ api, me, members, tell }) {
  const [tab, select] = useState('My form'),
    [member, choose] = useState('');
  const review = tab === 'Member answers',
    admin = isAdmin(me);
  const form = useLoad(
    () => (review && !member ? null : api.command('form.get', review ? { member } : {})),
    [api, tab, member],
  );
  useViewRefresh('teamForm', form.refresh);
  const saved = (message) => {
    tell(message);
    form.refresh();
  };
  return (
    <div className="page team-form stack">
      <div className="page-head">
        <h1>
          <ClipboardList size={22} /> Team form
        </h1>
        <IconButton icon={RefreshCw} label="Reload form" onClick={form.refresh} />
      </div>
      {admin && (
        <Tabs values={['My form', 'Member answers', 'Questions']} value={tab} onChange={select} />
      )}
      {admin && review && <MemberSelect members={members} value={member} change={choose} />}
      {form.loading && <p>Loading form…</p>}
      <ErrorText error={form.error} />
      {form.data &&
        form.data.member === (review ? member : me.id) &&
        (admin && tab === 'Questions' ? (
          <Questions api={api} data={form.data} saved={saved} />
        ) : (
          <Responses key={tab + member} api={api} data={form.data} review={review} saved={saved} />
        ))}
    </div>
  );
}
