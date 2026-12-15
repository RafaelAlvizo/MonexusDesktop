import React, { useState } from 'react';
import { Target, Plus, X, CheckCircle2 } from 'lucide-react';
import { allows, newId, sprintEnd, sprintProgress } from '../../functions/core/model.mjs';
import { Btn, Check, ErrorText, IconButton, Label, Modal, useJob } from '../ui.jsx';

const date = (day) =>
  new Date(day + 'T12:00:00').toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
const item = () => ({ id: newId('d'), title: '' });
function Planner({ api, board, initial, close, saved, today }) {
  const job = useJob();
  const [draft, set] = useState(
    () =>
      initial || {
        id: newId('s'),
        name: '',
        start: today,
        weeks: 2,
        goal: '',
        deliverables: [item()],
      },
  );
  const patch = (change) => set({ ...draft, ...change });
  const list = draft.deliverables;
  const end = sprintEnd(draft.start, draft.weeks);
  return (
    <Modal title={initial ? 'Edit sprint' : 'New sprint'} subtitle={board.name} onClose={close}>
      <div className="form-body scroll stack">
        <Label name="Sprint name">
          <input
            autoFocus
            maxLength={80}
            placeholder="Checkout launch"
            value={draft.name}
            onChange={(e) => patch({ name: e.target.value })}
          />
        </Label>
        <div className="form-grid">
          <Label name="Start date">
            <input
              type="date"
              value={draft.start}
              onChange={(e) => patch({ start: e.target.value })}
            />
          </Label>
          <Label name="Duration">
            <select value={draft.weeks} onChange={(e) => patch({ weeks: Number(e.target.value) })}>
              <option value={1}>1 week</option>
              <option value={2}>2 weeks</option>
            </select>
          </Label>
        </div>
        {end && <small>Through {date(end)}, inclusive</small>}
        <Label name="Goal">
          <textarea
            rows={3}
            maxLength={500}
            value={draft.goal}
            placeholder="What should the team achieve?"
            onChange={(e) => patch({ goal: e.target.value })}
          />
        </Label>
        <div>
          <strong>Deliverables</strong>
          <p className="sprint-help">
            List the results that prove the goal was reached. Editing a checked item resets its
            checkmark.
          </p>
        </div>
        {list.map((d, i) => (
          <div className="row sprint-input" key={d.id}>
            <input
              aria-label={'Deliverable ' + (i + 1)}
              maxLength={160}
              value={d.title}
              placeholder="Customers can pay by card"
              onChange={(e) =>
                patch({
                  deliverables: list.map((x) => (x === d ? { ...d, title: e.target.value } : x)),
                })
              }
            />
            <IconButton
              label={'Remove deliverable ' + (i + 1)}
              disabled={list.length === 1}
              icon={X}
              onClick={() => patch({ deliverables: list.filter((x) => x !== d) })}
            />
          </div>
        ))}
        <div>
          <Btn
            icon={Plus}
            disabled={list.length >= 25}
            onClick={() => patch({ deliverables: [...list, item()] })}
          >
            Add deliverable
          </Btn>
        </div>
        <ErrorText error={job.error} />
      </div>
      <footer>
        <Btn disabled={job.busy} onClick={close}>
          Cancel
        </Btn>
        <Btn
          kind="primary"
          disabled={
            job.busy ||
            !end ||
            !draft.name.trim() ||
            !draft.goal.trim() ||
            list.some((d) => !d.title.trim())
          }
          onClick={() =>
            job.run(async () => {
              const { id, rev, name, start, weeks, goal, deliverables } = draft;
              const result = await api.command('board.sprint', {
                board: board.id,
                id,
                ...(rev && { rev }),
                name,
                start,
                weeks,
                goal,
                deliverables: deliverables.map(({ id, title }) => ({ id, title })),
              });
              saved(result.id);
            })
          }
        >
          {initial ? 'Save changes' : 'Create sprint'}
        </Btn>
      </footer>
    </Modal>
  );
}
function state(plan, today) {
  if (plan.closedAt) return plan.reached ? 'Goal reached' : 'Goal missed';
  return today < plan.start ? 'Upcoming' : today > plan.end ? 'Ended · review due' : 'Active';
}
export default function Sprints({ api, board, role, sprint, selectSprint, today }) {
  const [panel, show] = useState(''),
    [editing, edit] = useState(null);
  const plans = board.sprints || [];
  const selected = plans.find((s) => s.id === sprint);
  const plan =
    selected ||
    plans.find((s) => state(s, today) === 'Active') ||
    plans.find((s) => !s.closedAt) ||
    plans[0];
  const admin = role === 'admin',
    canCheck = allows(role, board.policy.edit),
    job = useJob();
  const progress = plan && (plan.result || sprintProgress(plan, board.sprintFinish));
  const done = progress && progress.total === progress.delivered;
  const close = () => show('');
  const args = plan && { board: board.id, id: plan.id, rev: plan.rev };
  const summary = plan && (
    <span className="sprint-summary">
      <span>{state(plan, today)}</span>
      <progress
        aria-label="Deliverables completed"
        max={progress.total}
        value={progress.delivered}
      />
      {progress.delivered}/{progress.total} delivered · {progress.finished}/{progress.tickets}{' '}
      tickets done
    </span>
  );
  return (
    <section className="sprint-bar" aria-label="Sprints">
      <Target size={17} />
      <select
        value={sprint}
        aria-label="Filter by sprint"
        onChange={(e) => selectSprint(e.target.value)}
      >
        <option value="">All sprints</option>
        <option value="*">No sprint</option>
        {plans.map((s) => (
          <option key={s.id} value={s.id}>
            {s.name} · {state(s, today)}
          </option>
        ))}
      </select>
      {plan ? (
        <button className="sprint-preview" onClick={() => show('detail')} title={plan.goal}>
          <strong>{plan.name}</strong>
          {summary}
        </button>
      ) : (
        <span className="grow">No sprints yet. A board admin can plan the first goal.</span>
      )}
      {plan && <Btn onClick={() => show('detail')}>View sprint</Btn>}
      {admin && (
        <Btn
          icon={Plus}
          onClick={() => {
            edit(null);
            show('plan');
          }}
        >
          New sprint
        </Btn>
      )}
      {panel === 'plan' && admin && (
        <Planner
          {...{ api, board, today, close }}
          initial={editing}
          saved={(id) => {
            selectSprint(id);
            show('detail');
          }}
        />
      )}
      {panel === 'detail' && plan && (
        <Modal
          title={plan.name}
          subtitle={date(plan.start) + ' – ' + date(plan.end)}
          onClose={close}
        >
          <div className="form-body stack scroll sprint-detail">
            {summary}
            <section>
              <div className="eyebrow">Sprint goal</div>
              <p>{plan.goal}</p>
            </section>
            <strong>Deliverables</strong>
            {plan.deliverables.map((d) => (
              <Check
                key={d.id}
                checked={d.done}
                disabled={job.busy || !canCheck || !!plan.closedAt}
                onChange={() =>
                  job.run(() =>
                    api.command('board.deliverable', { ...args, item: d.id, done: !d.done }),
                  )
                }
              >
                {d.title}
              </Check>
            ))}
            <p className="sprint-help">
              {plan.closedAt
                ? 'Results were recorded at closing. Tickets can move to another sprint without changing these results.'
                : 'Check every deliverable to reach the goal. Assign work in Ticket → Workflow → Sprint. Ticket progress counts public cards in “' +
                  board.columns.find((c) => c.id === board.sprintFinish)?.name +
                  '”.'}
            </p>
            <ErrorText error={job.error} />
          </div>
          <footer>
            {admin && !plan.closedAt && (
              <>
                <Btn
                  disabled={job.busy}
                  onClick={() => {
                    edit(plan);
                    show('plan');
                  }}
                >
                  Edit sprint
                </Btn>
                <Btn disabled={job.busy} onClick={() => show('close')}>
                  Close sprint
                </Btn>
              </>
            )}
            <Btn
              kind="primary"
              onClick={() => {
                selectSprint(plan.id);
                close();
              }}
            >
              Show tickets
            </Btn>
          </footer>
        </Modal>
      )}
      {panel === 'close' && plan && (
        <Modal title="Close this sprint?" subtitle={plan.name} onClose={close}>
          <div className="form-body stack">
            {summary}
            <p>
              The goal will be recorded as <strong>{done ? 'reached' : 'missed'}</strong>. This
              freezes the results permanently. You can reassign unfinished tickets afterward.
            </p>
            <ErrorText error={job.error} />
          </div>
          <footer>
            <Btn disabled={job.busy} onClick={() => show('detail')}>
              Go back
            </Btn>
            <Btn
              kind="primary"
              disabled={job.busy}
              icon={CheckCircle2}
              onClick={() =>
                job.run(async () => {
                  await api.command('board.closeSprint', args);
                  close();
                })
              }
            >
              Confirm close
            </Btn>
          </footer>
        </Modal>
      )}
    </section>
  );
}
