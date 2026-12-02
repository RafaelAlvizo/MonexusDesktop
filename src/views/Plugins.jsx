import React, { useEffect, useState } from 'react';
import { ArrowUpRight, Clock3, Download, Monitor, MousePointer2, Pause, Play, Trash2 } from 'lucide-react';
import { Btn, ErrorText, Modal } from '../ui.jsx';
import { desktop, nativeAction } from '../native.mjs';

const command = (action, args = {}) => nativeAction('performance_plugin', { action, ...args });
function useBuddy() {
  const [state, setState] = useState(null);
  useEffect(() => {
    if (!desktop) return;
    const receive = e => { if (e.data?.kind === 'plugin_state') setState(e.data); };
    desktop.addEventListener('message', receive);
    command('status');
    return () => desktop.removeEventListener('message', receive);
  }, []);
  return state;
}

function Install({ state }) {
  return <Btn kind="primary" icon={Download} disabled={!desktop || !state || state.busy}
    onClick={() => command('install')}>{state?.busy ? 'Working…' : state?.update ? 'Update plugin' : 'Install plugin'}</Btn>;
}

export function BuddyDetails({ close }) {
  const state = useBuddy();
  const busy = !state || state.busy;
  const configure = patch => command('configure', { minutes: state.minutes, floating: state.floating, ...patch });
  return <Modal title="Performance Buddy" className="buddy-details" onClose={close}>
    <div className="form-body stack">
      <div className="buddy-intro"><img src="/buddy/robot.png" alt=""/><p>Keep an eye on memory and CPU usage, and review your running apps.</p></div>
      <section className="buddy-shortcuts"><h3>Quick actions</h3>
        <p><b>Left-click</b> the buddy to open Review apps.</p>
        <p><b>Right-click</b> to hide the buddy or open its plugin details in Monexus.</p>
        <p><b>Drag</b> the buddy to move it around your desktop.</p>
      </section>
      {state?.installed && <section className="buddy-settings" aria-label="Buddy settings">
        <label><span><MousePointer2 size={16}/>Show floating buddy</span>
          <input type="checkbox" role="switch" disabled={busy} checked={state.floating} onChange={e => configure({floating:e.target.checked})}/></label>
        <label><span><Clock3 size={16}/>Check usage every</span><select disabled={busy} value={state.minutes} onChange={e => configure({minutes:Number(e.target.value)})}>
          {[1,5,10,15,30,60].map(m => <option key={m} value={m}>{m} {m === 1 ? 'minute' : 'minutes'}</option>)}</select></label>
      </section>}
      {!desktop && <small>Open the Windows desktop app to install this plugin.</small>}
      <ErrorText error={state?.error}/>
    </div>
    <footer className="row wrap">
      {(!state?.installed || state.update) && <Install state={state}/>}
      {state?.installed && <>
        {state.enabled && <Btn icon={Monitor} disabled={busy} onClick={() => command('review')}>Review apps</Btn>}
        <Btn icon={state.enabled ? Pause : Play} disabled={busy} onClick={() => command(state.enabled ? 'disable' : 'enable')}>{state.enabled ? 'Disable' : 'Enable'}</Btn>
        <Btn icon={Trash2} disabled={busy} onClick={() => command('remove')}>Remove plugin</Btn>
      </>}
    </footer>
  </Modal>;
}

export default function Plugins({ showDetails }) {
  const state = useBuddy();
  return <div className="page"><div className="page-head"><div><div className="eyebrow">This computer</div><h1>Plugin library</h1></div></div>
    <article className="panel plugin-card"><div className="plugin-heading"><img src="/buddy/robot.png" alt=""/>
      <div><h2>Performance Buddy</h2><small>{state?.installed ? state.update ? 'Update available' : state.enabled ? 'Running' : 'Paused' : 'Windows plugin'}</small></div></div>
      <p>Monitor memory and CPU, and manage running apps.</p>
      <div className="row wrap">{(!state?.installed || state.update) && <Install state={state}/>}
        <Btn icon={ArrowUpRight} onClick={showDetails}>Plugin details</Btn></div>
      <ErrorText error={state?.error}/></article></div>;
}
