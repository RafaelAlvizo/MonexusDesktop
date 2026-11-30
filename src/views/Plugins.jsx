import React, { useEffect, useState } from 'react';
import { Activity, Download, Monitor, Pause, Play, Trash2 } from 'lucide-react';
import { Btn, Label, Check, ErrorText } from '../ui.jsx';
import { desktop, nativeAction } from '../native.mjs';

export default function Plugins() {
  const [state, setState] = useState(null);
  const command = (action, args = {}) => nativeAction('performance_plugin', { action, ...args });
  useEffect(() => {
    if (!desktop) return;
    const receive = e => { if (e.data?.kind === 'plugin_state') setState(e.data); };
    desktop.addEventListener('message', receive);
    command('status');
    return () => desktop.removeEventListener('message', receive);
  }, []);
  const busy = !state || state.busy;
  const configure = patch => command('configure', { minutes: state.minutes, floating: state.floating, ...patch });
  return <div className="page"><div className="page-head"><div><div className="eyebrow">This computer</div>
    <h1>Plugin library</h1></div></div>
    <article className="panel plugin-card">
      <div className="plugin-heading"><span className="plugin-icon"><Activity size={32}/></span><div>
        <small>{state?.installed ? state.enabled ? 'Installed · Running' : 'Installed · Paused' : 'Optional Windows plugin'}</small>
        <h2>Performance Buddy</h2></div></div>
      <p>Check memory and CPU usage while Monexus is running. Get a heads-up when resources run low and review which apps you can close.</p>
      {state?.installed && <div className="plugin-settings">
        <Label name="Check usage every"><select value={state.minutes} disabled={busy} onChange={e => configure({minutes: Number(e.target.value)})}>
          {[1, 5, 10, 15, 30, 60].map(m => <option key={m} value={m}>{m} {m === 1 ? 'minute' : 'minutes'}</option>)}
        </select></Label>
        <Check disabled={busy} checked={state.floating} onChange={e => configure({floating: e.target.checked})}>Show the floating buddy</Check>
        <small>{state.floating ? 'Drag the buddy by its title bar to move it.' : 'Warnings appear in Windows notifications. Click one to review apps.'}</small>
      </div>}
      <div className="row wrap">
        {(!state?.installed || state.update) && <Btn kind="primary" icon={Download} disabled={!desktop || busy}
          onClick={() => command('install')}>{state?.busy ? 'Working…' : state?.update ? 'Update plugin' : 'Install plugin'}</Btn>}
        {state?.installed && <>
          {state.enabled && <Btn icon={Monitor} disabled={busy} onClick={() => command('review')}>Review apps</Btn>}
          <Btn icon={state.enabled ? Pause : Play} disabled={busy} onClick={() => command(state.enabled ? 'disable' : 'enable')}>
            {state.enabled ? 'Disable' : 'Enable'}</Btn>
          <Btn icon={Trash2} disabled={busy} onClick={() => command('remove')}>Remove plugin</Btn>
        </>}
      </div>
      {!desktop && <small>Open the Windows desktop app to install this plugin.</small>}
      <ErrorText error={state?.error}/>
    </article></div>;
}
