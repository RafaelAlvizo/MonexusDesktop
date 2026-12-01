import React, { useEffect, useRef, useState } from 'react';
import { MoreHorizontal, Search, UserPlus, Volume2 } from 'lucide-react';
import { Avatar, Btn, ErrorText, Modal, useJob } from '../ui.jsx';

export function peerVolume(listener, speaker) {
  const stored = localStorage.getItem('monexus.playback.' + listener + '.' + speaker);
  return stored === null || !Number.isFinite(Number(stored)) ? 1 : Math.max(0, Math.min(1, Number(stored)));
}
export function Participants({ m, me, members, active, moderator, close, invite, actions }) {
  const [query, search] = useState(''), [sent, setSent] = useState({}), job = useJob();
  const present = new Map(active.map(row => [row.uid,row]));
  const people = members.filter(p => p.active && p.name.toLowerCase().includes(query.trim().toLowerCase()))
    .sort((a,b) => a.name.localeCompare(b.name));
  return <Modal title="Participants" className="participants-panel" onClose={close}>
    <div className="form-body">
      <label className="participant-search"><Search size={16}/><input autoFocus type="search" placeholder="Find a teammate" value={query} onChange={e => search(e.target.value)} /></label>
      <div className="participant-lists">
        <h4>In this meeting <span>{active.length}</span></h4>
        {people.filter(p => present.has(p.id)).map(p => <div className="participant-row" key={p.id}>
          <Avatar person={p} small/><div><strong>{p.name}{p.id === me.id ? ' (you)' : ''}</strong>
          <small>{m.host === p.id ? 'Host' : m.cohosts?.includes(p.id) ? 'Co-host' : 'Participant'} · {present.get(p.id).muted ? 'Muted' : 'Microphone on'}</small></div>
          {p.id !== me.id && <button title={'Actions for ' + p.name} aria-label={'Actions for ' + p.name} onClick={e => actions(e,present.get(p.id))}><MoreHorizontal size={18}/></button>}
        </div>)}
        <h4>Invite to meeting</h4>
        {people.filter(p => !present.has(p.id) && (moderator || !m.removed?.includes(p.id))).map(p => <div className="participant-row" key={p.id}>
          <Avatar person={p} small/><div><strong>{p.name}</strong></div>
          <Btn icon={UserPlus} disabled={job.busy || !!sent[p.id]} onClick={() => job.run(async () => {
            await invite(p.id); setSent(old => ({...old,[p.id]:true}));
          })}>{sent[p.id] ? 'Invited' : 'Invite'}</Btn>
        </div>)}
      </div><ErrorText error={job.error}/>
    </div></Modal>;
}
export function ParticipantMenu({ menu, person, row, m, host, moderator, moderate, level, setLevel, close }) {
  const panel = useRef(null), job = useJob();
  useEffect(() => {
    panel.current?.focus();
    const outside = e => { if (!panel.current?.contains(e.target)) close(); };
    const key = e => { if (e.key === 'Escape') { e.stopPropagation(); close(); } };
    document.addEventListener('pointerdown',outside,true); document.addEventListener('keydown',key,true);
    return () => {document.removeEventListener('pointerdown',outside,true); document.removeEventListener('keydown',key,true);};
  }, [menu.target]);
  const action = (label, control) => <button disabled={job.busy} onClick={() => job.run(async () => { await moderate(row,control); close(); })}>{label}</button>;
  return <div className="participant-menu" style={{left:menu.x,top:menu.y}} tabIndex={-1} ref={panel} role="dialog" aria-label={'Controls for ' + person?.name}>
    <strong>{person?.name}</strong>
    <label><span><Volume2 size={15}/> Volume <b>{Math.round(level * 100)}%</b></span>
      <input type="range" min="0" max="1" step=".01" value={level} onChange={e => setLevel(Number(e.target.value))}/></label>
    {moderator && <>
      {row.muted ? action('Ask to unmute','unmute') : action('Mute microphone','mute')}
      {row.camera ? <>{action('Ask to turn off video','requestVideoOff')}{action('Turn off video','videoOff')}</> : action('Ask to turn on video','videoOn')}
      {row.sharing && action('Stop screen sharing','stopShare')}
      {host && (m.cohosts?.includes(row.uid) ? action('Remove co-host role','removeCohost') : action('Make co-host','cohost'))}
      {action('Remove from meeting','remove')}
    </>}
    <ErrorText error={job.error}/></div>;
}
