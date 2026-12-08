import React,{useEffect,useRef,useState} from 'react';
import {Mail,ExternalLink,RefreshCw} from 'lucide-react';
import {Btn,Label,ErrorText,openLink} from '../ui.jsx';
import {desktop,nativeAction} from '../native.mjs';

export default function Gmail({me}) {
  const [inbox,setInbox]=useState(null),[email,setEmail]=useState(''),[password,setPassword]=useState('');
  const [busy,setBusy]=useState(false),[error,setError]=useState(''); const request=useRef('');
  function load(action) {
    if(!desktop) return;
    const requestId=crypto.randomUUID();request.current=requestId;setBusy(true);setError('');
    nativeAction('gmail_inbox',{action,account:me.id,requestId,...(action==='connect' && {email,password})});
    setPassword('');
  }
  useEffect(()=>{
    if(!desktop) return;
    const receive=e=>{const d=e.data;if(d?.kind!=='gmail_inbox'||d.account!==me.id||d.requestId!==request.current)return;
      setBusy(false);setError(d.error || '');if(d.result)setInbox(d.result);};
    desktop.addEventListener('message',receive);load('refresh');
    return ()=>desktop.removeEventListener('message',receive);
  },[me.id]);
  const base='https://mail.google.com/mail/u/'+(inbox?.email ? encodeURIComponent(inbox.email) : '0')+'/';
  return <div className="page"><div className="page-head"><h1>Gmail</h1><Btn icon={ExternalLink} onClick={()=>openLink(base)}>Open Gmail</Btn></div>
    {desktop && (inbox?.email ? <section className="panel stack"><div className="section-line"><div><h2>Inbox</h2><small>{inbox.email}</small></div>
      <div className="row"><Btn icon={RefreshCw} disabled={busy} onClick={()=>load('refresh')}>Refresh</Btn>
        <Btn disabled={busy} onClick={()=>load('disconnect')}>Disconnect</Btn></div></div>
      {inbox.rows.map((m,i)=><button className="resource-row" key={m.id+i} onClick={()=>openLink(base+'#inbox/'+m.id)}><Mail size={18}/>
        <span className="resource-name"><strong>{m.subject || '(No subject)'}</strong><small>{m.from}</small></span><small>{m.date}</small></button>)}
      {!inbox.rows.length && <p>Your inbox is empty.</p>}</section> :
      <form className="panel stack gmail-connect" onSubmit={e=>{e.preventDefault();load('connect');}}><h2>Connect your inbox</h2>
        <p>Preview your latest 25 messages on this computer. Open a message to read or reply in Gmail.</p>
        <Label name="Google email"><input required type="email" value={email} onChange={e=>setEmail(e.target.value)}/></Label>
        <Label name="Google app password"><input required type="password" autoComplete="off" value={password} onChange={e=>setPassword(e.target.value)}/></Label>
        <small>Use an app password from your Google account with 2-Step Verification. Windows encrypts it for this user.</small>
        <div className="row"><button className="btn primary" disabled={busy}>Connect Gmail</button>
          <Btn onClick={()=>openLink('https://myaccount.google.com/apppasswords')}>Get an app password</Btn></div></form>)}
    {error && !inbox?.email && desktop && <Btn disabled={busy} onClick={()=>load('disconnect')}>Forget saved connection</Btn>}
    {busy && <p role="status">Opening Gmail…</p>}<ErrorText error={error}/>
  </div>;
}
