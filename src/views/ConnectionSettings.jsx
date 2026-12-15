import React, { useState } from 'react';
import { Access } from './Sharing.jsx';
import { Btn, Label, ErrorText, useJob, useLoad } from '../ui.jsx';
import { contributionLabels, defaultContribution } from '../../functions/core/model.mjs';
export function Contributions({ api, me, members, contributions, tell }) {
  const [key, choose] = useState('drive'),
    [draft, set] = useState(null),
    job = useJob();
  const acl =
    draft ||
    contributions[key] ||
    defaultContribution(key);
  return (
    <section className="panel stack">
      <h2>Resource contributions</h2>
      <Label name="Permission">
        <select
          value={key}
          onChange={(e) => {
            choose(e.target.value);
            set(null);
          }}
        >
          {Object.entries(contributionLabels)
            .map(([id, name]) => (
              <option key={id} value={id}>
                {name}
              </option>
            ))}
        </select>
      </Label>
      <Access
        key={key}
        api={api}
        members={members}
        acl={acl}
        set={set}
        title="Who can contribute"
      />
      <Btn
        kind="primary"
        disabled={!draft || job.busy}
        onClick={() =>
          job.run(async () => {
            await api.command('contributions.set', { key, acl });
            tell?.('Permission saved.');
            set(null);
          })
        }
      >
        Save permission
      </Btn>
      <ErrorText error={job.error} />
    </section>
  );
}
const tokenPermissions = {
  read: { label: 'Read only', detail: 'Read the boards, tickets, notes, documents, and whiteboards available to you.' },
  write: { label: 'Read and write', detail: 'Also create or edit tickets and your notes, and add document links.' },
  full: { label: 'Full access', detail: 'Send messages, start meetings, manage boards and files, set permissions, and manage roles and members with your current workspace permissions.' },
};
function CursorWebhooks({ api }) {
  const hooks=useLoad(() => api.command('mcp.cursorHooks'),[api]);
  const [selected,select]=useState(''), [key,setKey]=useState(''), [saved,setSaved]=useState('');
  const job=useJob(), hook=hooks.data?.find(h=>h.id===selected) || hooks.data?.[0];
  if (!hook) return <ErrorText error={hooks.error}/>;
  return <div className="stack">
    <h3>Cursor webhooks</h3>
    <Label name="Automation"><select value={hook.id} onChange={e=>{select(e.target.value);setKey('');setSaved('');}}>
      {hooks.data.map(h=><option key={h.id} value={h.id}>{h.automation}</option>)}
    </select></Label>
    <small>In the automation’s Webhook trigger, choose Generate auth header. Paste the header or its key here.</small>
    <Label name="Cursor webhook API key"><input type="password" autoComplete="off" spellCheck={false}
      placeholder={hook.configured ? 'Enter a replacement key' : 'Webhook API key'} value={key}
      onChange={e=>{setKey(e.target.value);setSaved('');}}/></Label>
    <div><Btn disabled={job.busy || !key.trim()} onClick={()=>job.run(async()=>{
      await api.command('mcp.cursorAuth',{id:hook.id,rev:hook.rev,key});
      setKey('');setSaved('Webhook key saved.');hooks.refresh();
    })}>Save webhook key</Btn></div>
    {saved && <small role="status">{saved}</small>}<ErrorText error={job.error}/>
  </div>;
}
export function AssistantConnection({ api }) {
  const [lifetime, setLifetime] = useState(''), [permission, setPermission] = useState('');
  const [restricted,setRestricted]=useState(false), [selected,setSelected]=useState([]);
  const tokenAreas=['chat','files','meetings','team','forms','warnings','eod','figma','webhooks','boards','notes','library','whiteboards','settings'];
  const [token, setToken] = useState(''), [reveal, setReveal] = useState(false);
  const job = useJob(), status = useLoad(() => api.command('mcp.status'), [api]);
  const [name,setName] = useState(''), [issuedId,setIssuedId] = useState('');
  const entries = status.data?.tokens || [];
  return (
    <section className="panel stack">
      <h2>Connect an AI assistant</h2>
      <p>In your assistant’s MCP settings, add this remote Streamable HTTP server and use your personal token as a Bearer authorization header.</p>
      <Label name="MCP server URL">
        <input readOnly value={api.mcpUrl} onFocus={e => e.target.select()} />
      </Label>
      <Label name="Assistant or token name"><input maxLength={80} value={name} onChange={e=>setName(e.target.value)} placeholder="e.g. Project assistant"/></Label>
      <div className="form-grid">
        <Label name="Token lifetime">
          <select value={lifetime} onChange={e=>setLifetime(e.target.value)} disabled={job.busy}>
            <option value="" disabled>Choose a lifetime…</option>
            <option value="temporary">Temporary · 30 days</option>
            <option value="permanent">Permanent · until revoked</option>
          </select>
        </Label>
        <Label name="Token permissions">
          <select value={permission} onChange={e=>{setPermission(e.target.value);setSelected([]);}} disabled={job.busy}>
            <option value="" disabled>Choose permissions…</option>
            {Object.entries(tokenPermissions).map(([key,choice])=><option key={key} value={key}>{choice.label}</option>)}
          </select>
        </Label>
      </div>
      {permission && <small>{restricted ? 'Only the selected permissions will be available to this assistant.' : tokenPermissions[permission].detail}</small>}
      {permission && <div>
        <label><input type="checkbox" checked={restricted} disabled={job.busy} onChange={e=>setRestricted(e.target.checked)} /> Limit access by area</label>
        {restricted && <div className="form-grid">{tokenAreas.map(area=><fieldset key={area}>
          <legend>{area==='eod'?'EOD':area[0].toUpperCase()+area.slice(1)}</legend>
          {(permission==='read'?['read']:['read','write']).map(mode=>{
            const scope=area+'.'+mode;
            return <label key={scope}><input type="checkbox" checked={selected.includes(scope)} disabled={job.busy}
              onChange={e=>setSelected(old=>e.target.checked?[...old,scope]:old.filter(s=>s!==scope))} /> {mode==='read'?'Read':'Write'}</label>;
          })}
        </fieldset>)}</div>}
      </div>}
      {entries.map(key => <div className="resource-row" key={key.id}>
        <div><strong>{key.name}</strong><small>{key.permission==='full' && !key.workspaceControl ? 'Legacy full access' : tokenPermissions[key.permission]?.label} · {key.expires ? 'Expires '+new Date(key.expires).toLocaleDateString() : 'No expiration'}{key.scopes?.length ? ' · '+key.scopes.join(', ') : ''}</small></div>
        <Btn disabled={job.busy} onClick={()=>job.run(async()=>{
          await api.command('mcp.revoke',{id:key.id}); if(issuedId===key.id) setToken(''); status.refresh();
        })}>Revoke</Btn></div>)}
      {token && <div className="stack">
        <Label name="Personal access token">
          <input type={reveal ? 'text' : 'password'} autoComplete="off" spellCheck={false} readOnly value={token} onFocus={e => e.target.select()} />
        </Label>
        <div className="row">
          <Btn onClick={()=>job.run(()=>navigator.clipboard.writeText(token))}>Copy token</Btn>
          <Btn aria-pressed={reveal} onClick={()=>setReveal(!reveal)}>{reveal ? 'Hide token' : 'Show token'}</Btn>
        </div>
      </div>}
      <div className="row">
        <Btn kind="primary" disabled={job.busy || !name.trim() || !lifetime || !permission || (restricted && !selected.length)} onClick={()=>job.run(async ()=>{
          const result = await api.command('mcp.create',{name:name.trim(),lifetime,permission,workspaceControl:permission === 'full',...(restricted?{scopes:selected}:{})});
          setName(''); setIssuedId(result.id); setReveal(false); setToken(result.token); status.refresh();
        })}>Generate token</Btn>
      </div>
      <ErrorText error={job.error || status.error}/>
      {entries.length > 0 && <CursorWebhooks api={api}/>}
    </section>
  );
}

export async function profileImage(file) {
  if (
    !file ||
    !/^image\/(jpeg|png|webp)$/.test(file.type) ||
    file.size > 12 * 1048576
  )
    throw Error('Choose a PNG, JPEG or WebP image up to 12 MB.');
  const image = await createImageBitmap(file);
  try {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 112;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, 112, 112);
    const size = Math.min(image.width, image.height);
    ctx.drawImage(
      image,
      (image.width - size) / 2,
      (image.height - size) / 2,
      size,
      size,
      0,
      0,
      112,
      112,
    );
    return canvas.toDataURL('image/jpeg', 0.82);
  } finally {
    image.close();
  }
}
