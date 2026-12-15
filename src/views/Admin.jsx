import { WarningHistory } from './Warnings.jsx';
import {Roles} from './Sharing.jsx';
import React, { useState } from 'react';
import { Plus, Settings2, Trash2, ShieldCheck, KeyRound } from 'lucide-react';
import { githubEvents, eventNames, deliveryAudience } from '../../functions/core/model.mjs';
import {
  Btn,
  Label,
  Check,
  Tabs,
  Modal,
  IconButton,
  Avatar,
  ErrorText,
  useJob,
  useLoad,
  openLink,
} from '../ui.jsx';
import { Contributions } from './ConnectionSettings.jsx';
import { DeliveryOptions } from './Preferences.jsx';
function MemberPassword({ api, member, close, saved }) {
  const [password, setPassword] = useState(''), [visible, show] = useState(false);
  const [copied, setCopied] = useState(false), job = useJob();
  function change(value) { setPassword(value); setCopied(false); }
  function generate() {
    const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
    change(Array.from(crypto.getRandomValues(new Uint8Array(24)), n => alphabet[n % 64]).join(''));
    show(true);
  }
  return <Modal title="Set password" subtitle={member.email} onClose={() => !job.busy && close()}>
    <form onSubmit={e => { e.preventDefault(); job.run(async () => {
      await api.command('member.password', {member: member.id, password});
      saved();
    }); }}>
      <div className="form-body stack">
        <p>{member.name} can sign in with the new password as soon as you save it. Share it with them directly.</p>
        <Label name="New password"><input autoFocus type={visible ? 'text' : 'password'} autoComplete="new-password"
          required minLength={6} maxLength={128} value={password} disabled={job.busy} onChange={e => change(e.target.value)} /></Label>
        <div className="row wrap">
          <Btn disabled={job.busy} onClick={generate}>Generate password</Btn>
          <Btn disabled={!password || job.busy} onClick={() => show(!visible)}>{visible ? 'Hide' : 'Show'}</Btn>
          <Btn disabled={!password || job.busy} onClick={() => job.run(async () => {
            await navigator.clipboard.writeText(password); setCopied(true);
          })}>{copied ? 'Copied' : 'Copy password'}</Btn>
        </div>
        <ErrorText error={job.error}/>
      </div>
      <footer><Btn onClick={close} disabled={job.busy}>Cancel</Btn>
        <button className="btn primary" disabled={job.busy || password.length < 6}>Set password</button></footer>
    </form>
  </Modal>;
}
function Member({ api, me, initial, onClose, saved }) {
  const [email, set] = useState(initial?.email || ''),
    [role, choose] = useState(initial?.role || 'member'),
    [active, enable] = useState(initial?.active ?? true),
    [confirm, setConfirm] = useState(false),
    job = useJob();
  return (
    <Modal
      title={initial ? 'Manage member' : 'Approve member'}
      onClose={onClose}
    >
      <div className="form-body">
        <p className="muted">
          Members register and verify their email before approval.
        </p>
        <Label name="Verified email">
          <input
            type="email"
            value={email}
            disabled={!!initial}
            onChange={(e) => set(e.target.value)}
          />
        </Label>
        <Label name="Workspace role">
          <select value={role} onChange={(e) => choose(e.target.value)}>
            <option value="member">Member</option>
            {me.role === 'owner' && <option value="admin">Admin</option>}
          </select>
        </Label>
        <Check checked={active} onChange={(e) => enable(e.target.checked)}>
          Allow workspace access
        </Check>
        <small>Pausing access blocks chats, meetings, boards and resources. Their profile and permissions stay saved for when you restore access.</small>
        <ErrorText error={job.error} />
      </div>
      {initial && confirm && <p className="form-body" role="alert">Remove {initial.name} from the workspace? They will lose access immediately. Their past messages and tickets stay in the workspace.</p>}
      <footer>
        {initial && <Btn kind="danger" disabled={job.busy} onClick={() => confirm ? job.run(async()=>{
          await api.command('member.remove',{member:initial.id,rev:initial.rev || 0}); saved();
        }) : setConfirm(true)}>{confirm ? 'Confirm removal' : 'Remove membership'}</Btn>}
        {confirm && <Btn onClick={()=>setConfirm(false)}>Cancel</Btn>}
        <Btn
          kind="primary"
          disabled={job.busy || confirm}
          onClick={() =>
            job.run(async () => {
              await api.command('member.save', { email, active, role, ...(initial && {rev:initial.rev || 0}) });
              saved();
            })
          }
        >
          Save membership
        </Btn>
      </footer>
    </Modal>
  );
}
function PolicyForm({ api, scope, initial, policy, tell }) {
  const [v, set] = useState(initial),
    job = useJob();
  return (
    <>
      <DeliveryOptions value={v} policy={policy} onChange={set} inherit={!!(scope.target || scope.audience)} />
      <Btn
        kind="primary"
        disabled={job.busy}
        onClick={() =>
          job.run(async () => {
            await api.command('policy.set', { ...scope, value: v });
            tell('Delivery policy saved.');
          })
        }
      >
        Save policy
      </Btn>
      <ErrorText error={job.error} />
    </>
  );
}
function Policies({ api, members, tell }) {
  const [target, choose] = useState('');
  const person = members.find(m => target === 'person/' + m.id);
  const scope = person ? { target: person.id } : target ? { audience: target } : {};
  const value = useLoad(async () => {
    const [initial, defaults, group] = await Promise.all([api.command('policy.get', scope),
      target ? api.command('policy.get') : null,
      person ? api.command('policy.get', { audience: deliveryAudience(person) }) : null]);
    return { target, initial, policy: { defaults, group } };
  }, [api, target, person?.role]);
  return (
    <>
      <h2>Notification delivery</h2>
      <p className="muted">Choose workspace defaults, adjust them for a role, or set exceptions for one person. People can mute any delivery method you enable.</p>
      <Label name="Apply settings to">
        <select value={target} onChange={(e) => choose(e.target.value)}>
          <option value="">Workspace defaults</option>
          <option value="members">All workspace members</option>
          <option value="admins">Administrators and owner</option>
          {members
            .filter((m) => m.active)
            .map((m) => (
              <option key={m.id} value={'person/' + m.id}>
                {m.name} · {m.role}
              </option>
            ))}
        </select>
      </Label>
      {value.data?.target === target && (
        <PolicyForm
          key={target}
          {...{ api, scope, tell }}
          initial={value.data.initial} policy={value.data.policy}
        />
      )}
      <ErrorText error={value.error} />
    </>
  );
}
function RepositoryEvents({ api, repo, tell }) {
  const [selected, setSelected] = useState(repo.events), job = useJob();
  return <section className="field-box stack"><h3>{repo.name}</h3>
    <div className="row wrap">{githubEvents.map(e =>
      <Check key={e} checked={selected.includes(e)} onChange={v => setSelected(v.target.checked
        ? [...selected,e] : selected.filter(k => k !== e))}>{eventNames[e]}</Check>)}</div>
    <div><Btn onClick={() => job.run(async () => {
      await api.command('repositories.events', { repo: repo.repo, installation: repo.installation, events: selected });
      tell('Notification events saved.');
    })} disabled={job.busy}>Save events</Btn></div><ErrorText error={job.error} />
  </section>;
}
function Repositories({ api, initial, tell, refresh }) {
  return <>
    <h2>Repository notifications</h2>
    <p className="muted">Connect the company GitHub App and choose repositories on GitHub. Your teammates receive updates in Monexus using their workspace accounts.</p>
    {initial.url ? <div className="row"><Btn kind="primary" onClick={() => openLink(initial.url)}>Connect on GitHub ↗</Btn>
      <Btn onClick={refresh}>Refresh repositories</Btn></div> :
      <div className="stack"><p className="muted">Register the company GitHub App, then enter its slug and owner ID in the Firebase Functions environment as GITHUB_APP_SLUG and GITHUB_OWNER_ID.</p>
        <div><Btn onClick={() => openLink('https://github.com/settings/apps')}>Open GitHub App settings ↗</Btn></div></div>}
    {initial.repos.length === 0 && <p className="muted">No repositories connected. After choosing repositories on GitHub, return here and refresh.</p>}
    {initial.repos.map(r => <RepositoryEvents key={r.installation + '/' + r.repo} api={api} repo={r} tell={tell} />)}
  </>;
}
function Limits({ api, tell, initial }) {
  const [v, set] = useState(initial.maxMiB),
    job = useJob();
  return (
    <>
      <Label name="Maximum upload size (MiB)">
        <input
          type="number"
          min="1"
          max="5120"
          value={v}
          onChange={(e) => set(e.target.value)}
        />
      </Label>
      <Btn
        kind="primary"
        onClick={() =>
          job.run(async () => {
            await api.command('limits.save', { maxMiB: Number(v) });
            tell('Upload limit saved.');
          })
        }
      >
        Save limit
      </Btn>
      <ErrorText error={job.error} />
    </>
  );
}
export default function Admin({ api, me, members, tell, contributions, onProfile }) {
  const [tab, set] = useState('Members'),
    [edit, choose] = useState(undefined),
    [resetMember, setResetMember] = useState(null),
    [accessMember, setAccessMember] = useState(null), accessJob = useJob(),
    loaded = useLoad(
      () =>
        tab === 'GitHub'
          ? api.command('repositories.connection')
          : tab === 'Uploads'
            ? api.command('limits.get')
            : null,
      [api, tab],
    );
  return (
    <div className="page">
      <div className="page-head">
        <div>
          <div className="eyebrow">Workspace</div>
          <h1>Administration</h1>
        </div>
        {tab === 'Members' && (
          <Btn kind="primary" icon={Plus} onClick={() => choose(null)}>
            Approve member
          </Btn>
        )}
      </div>
      <Tabs
        values={[
          'Members',
          'Warnings',
          'Team roles',
          'Access controls',
          'Notification policy',
          'GitHub',
          'Uploads',
        ]}
        value={tab}
        onChange={set}
      />
      <div className="panel stack">
        {tab === 'Members' ? (
          members.map((m) => (
            <div className="resource-row" key={m.id}>
              <button className="person-link" aria-label={'View profile of ' + m.name} onClick={() => onProfile(m)}>
                <Avatar person={m} /></button>
              <button className="person-link grow" onClick={() => onProfile(m)}>
                <strong>{m.name}</strong>
                <small>{m.email}</small>
              </button>
              <span className="chip neutral">
                {m.active ? m.role : 'Access paused'}
              </span>
              {m.id !== me.id && m.role !== 'owner' && <Btn onClick={() => { accessJob.setError(''); setAccessMember(m); }}>
                {m.active ? 'Pause access' : 'Restore access'}</Btn>}
              {m.id !== me.id &&
                m.role !== 'owner' &&
                (me.role === 'owner' || m.role === 'member') && (
                  <>{m.active && <IconButton icon={KeyRound} label={'Set password for ' + m.name}
                    onClick={() => setResetMember(m)} />}
                  <IconButton
                    icon={Settings2}
                    label={'Manage ' + m.name}
                    onClick={() => choose(m)}
                  /></>
                )}
            </div>
          ))
        ) : tab === 'Warnings' ? <WarningHistory {...{api,me,members,tell}}/> : tab === 'Team roles' ? <Roles {...{api,members}}/> : tab === 'Access controls' ? (
          <Contributions {...{api, me, members, contributions, tell}} />
        ) : tab === 'Notification policy' ? (
          <Policies {...{ api, members, tell }} />
        ) : tab === 'GitHub' && Array.isArray(loaded.data?.repos) ? (
          <Repositories refresh={loaded.refresh} {...{ api, tell }} initial={loaded.data} />
        ) : tab === 'Uploads' && loaded.data?.maxMiB ? (
          <Limits {...{ api, tell }} initial={loaded.data} />
        ) : null}
        <ErrorText error={loaded.error} />
      </div>
      {edit !== undefined && (
        <Member
          {...{ api, me }}
          initial={edit}
          onClose={() => choose(undefined)}
          saved={() => {
            choose(undefined);
            tell('Membership saved.');
          }}
        />
      )}
      {accessMember && <Modal title={accessMember.active ? 'Pause workspace access?' : 'Restore workspace access?'} subtitle={accessMember.name}
        onClose={() => !accessJob.busy && setAccessMember(null)}>
        <div className="form-body"><p>{accessMember.active ? 'This person will lose access to workspace content, including chats and boards. Their profile, messages and permissions will be kept.' : 'This person can sign in again with their saved roles and permissions.'}</p><ErrorText error={accessJob.error}/></div>
        <footer><Btn disabled={accessJob.busy} onClick={() => setAccessMember(null)}>Cancel</Btn>
        <Btn kind="primary" disabled={accessJob.busy} onClick={() => accessJob.run(async () => {
          await api.command('member.save',{email:accessMember.email,active:!accessMember.active,role:accessMember.role,rev:accessMember.rev || 0,accessOnly:true});
          tell(accessMember.active ? 'Workspace access paused.' : 'Workspace access restored.'); setAccessMember(null);
        })}>{accessMember.active ? 'Pause access' : 'Restore access'}</Btn></footer>
      </Modal>}
      {resetMember && <MemberPassword api={api} member={resetMember} close={() => setResetMember(null)}
        saved={() => { setResetMember(null); tell('Password set for ' + resetMember.email + '.'); }} />}
    </div>
  );
}
