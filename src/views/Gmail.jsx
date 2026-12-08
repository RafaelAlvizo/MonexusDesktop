import React,{useEffect,useRef,useState} from 'react';
import PostalMime,{addressParser} from 'postal-mime';
import {ArrowLeft,ChevronLeft,ChevronRight,Download,ExternalLink,Inbox,Mail,MailOpen,PenLine,RefreshCw,Reply,Search,Send} from 'lucide-react';
import {Btn,ErrorText,IconButton,Label,Modal,openLink,saveBlob} from '../ui.jsx';
import {desktop,nativeAction} from '../native.mjs';

const safeTags=new Set('p div span br hr h1 h2 h3 h4 ol ul li b strong i em u s blockquote pre code table tbody thead tr td th'.split(' '));
function MessageBody({message}) {
  const body=React.useMemo(()=>{
    if(!message.html)return <div className="mail-text">{message.text || 'This message has no text.'}</div>;
    const template=document.createElement('template');
    template.innerHTML=message.html;
    function render(node,key,depth) {
      if(node.nodeType===3)return node.nodeValue;
      if(node.nodeType!==1 || depth>50)return null;
      const tag=node.localName;
      if(['style','script','template','object','iframe','svg','form','noscript','head','link'].includes(tag))return null;
      if(tag==='img')return node.getAttribute('alt') || null;
      const children=Array.from(node.childNodes,(n,i)=>render(n,i,depth+1));
      if(tag==='a' && /^https?:\/\//i.test(node.getAttribute('href') || ''))
        return <a key={key} href={node.getAttribute('href')} onClick={e=>{e.preventDefault();openLink(e.currentTarget.href);}}>{children}</a>;
      if(tag==='br' || tag==='hr')return React.createElement(tag,{key});
      return React.createElement(safeTags.has(tag)?tag:React.Fragment,{key},children);
    }
    return Array.from(template.content.childNodes,(n,i)=>render(n,i,0));
  },[message]);
  return <div className="mail-body">{body}</div>;
}
function MailMark(){return <div className="mail-mark"><Mail size={34} strokeWidth={1.5}/></div>;}
function person(header) {
  const address=addressParser(header || '')[0];
  return address?.name || address?.address || header || 'Unknown sender';
}
function when(value) {
  const date=new Date(value);
  if(!Number.isFinite(date.getTime()))return '';
  return date.toDateString()===new Date().toDateString()?date.toLocaleTimeString([],{hour:'numeric',minute:'2-digit'}):
    date.toLocaleDateString([],{month:'short',day:'numeric',...(date.getFullYear()!==new Date().getFullYear() && {year:'numeric'})});
}
export default function Gmail({me}) {
  const [account,setAccount]=useState(''),[connect,setConnect]=useState(false),[email,setEmail]=useState(''),[password,setPassword]=useState('');
  const [list,setList]=useState(null),[folder,selectFolder]=useState('inbox'),[pages,setPages]=useState(['']),[term,search]=useState('');
  const [selected,select]=useState(null),[message,read]=useState(null),[compose,draft]=useState(null);
  const [busy,working]=useState(desktop ? 'status' : ''),[error,fail]=useState(''),[notice,notify]=useState('');
  const pending=useRef(null),mounted=useRef(false),generation=useRef(0);
  const web='https://mail.google.com/mail/u/'+encodeURIComponent(account || '0')+'/';
  function request(action,options={}) {
    return new Promise((resolve,reject)=>{
      const requestId=crypto.randomUUID();
      const timeout=setTimeout(()=>{pending.current=null;reject(Error(action==='send'?
        'Gmail did not confirm delivery. Check Sent before sending again.':'Gmail took too long to respond. Try again.'));},90000);
      pending.current={requestId,resolve,reject,timeout};
      nativeAction('gmail_inbox',{account:me.id,requestId,action,...options});
    });
  }
  async function job(action,fn) {
    if(pending.current)return;
    const run=generation.current;
    working(action);fail('');notify('');
    try { await fn(); }
    catch(e){if(mounted.current && run===generation.current)fail(e.message);}
    finally{if(mounted.current && run===generation.current)working('');}
  }
  function showList(result) {
    setAccount(result.email || '');setList(result.rows?result:null);select(null);read(null);
  }
  useEffect(()=>{
    if(!desktop)return;
    mounted.current=true;
    const receive=e=>{
      const d=e.data,p=pending.current;
      if(!p || d?.kind!=='gmail_inbox' || d.account!==me.id || d.requestId!==p.requestId)return;
      clearTimeout(p.timeout);pending.current=null;
      if(d.error)p.reject(Error(d.error));else p.resolve(d.result);
    };
    desktop.addEventListener('message',receive);
    job('status',async()=>{
      const status=await request('status');setAccount(status.email || '');
      if(status.email)showList(await request('refresh',{folder:'inbox'}));
    });
    return ()=>{
      desktop.removeEventListener('message',receive);mounted.current=false;generation.current++;
      const p=pending.current;if(p){clearTimeout(p.timeout);pending.current=null;p.reject(Error('Mailbox closed.'));}
    };
  },[me.id]);
  function load(next=folder,stack=['']) {
    job('refresh',async()=>{
      const result=await request('refresh',{folder:next,before:stack.at(-1)});
      showList(result);selectFolder(next);setPages(stack);search('');
    });
  }
  function open(row) {
    job('read',async()=>{
      select(row);read(null);
      const {raw}=await request('read',{folder,validity:list.validity,uid:row.uid});
      const bytes=Uint8Array.from(atob(raw),c=>c.charCodeAt(0));
      read(await PostalMime.parse(bytes));
      setList(v=>({...v,rows:v.rows.map(r=>r.uid===row.uid?{...r,unread:false}:r)}));
    });
  }
  const rows=(list?.rows || []).filter(r=>[r.subject,r.from,r.to].join(' ').toLowerCase().includes(term.trim().toLowerCase()));
  const folderName=folder==='sent'?'Sent':'Inbox';
  function write(reply=false) {
    fail('');notify('');
    const target=reply && (folder==='sent'?message.to?.[0]:message.replyTo?.[0] || message.from);
    draft({to:target?.address || '',subject:reply ? (/^re:/i.test(message.subject || '')?'':'Re: ')+(message.subject || '') : '',
      body:'',parent:reply ? message.messageId || '' : ''});
  }
  const errors=<ErrorText error={error}/>;
  return <div className="page gmail-page"><header className="page-head"><h1>Gmail</h1>
    <Btn icon={ExternalLink} onClick={()=>openLink(web+(selected?'#'+folder+'/'+selected.id:''))}>Open in Gmail</Btn></header>
    {!account ? <section className="mail-welcome"><MailMark/><h2>Your Gmail in Monexus</h2>
      <p>Read, compose and reply from your workspace.</p>
      {desktop ? <div className="mail-provider"><div className="row"><Mail size={21}/><strong>Google account</strong></div>
        <Btn kind="primary" disabled={!!busy} onClick={()=>{setConnect(true);fail('');}}>Connect Gmail</Btn></div> :
        <Btn kind="primary" onClick={()=>openLink(web)}>Open Gmail in browser</Btn>}
      {busy && <small role="status">Opening mailbox…</small>}{!connect && errors}
    </section> : <>
    <div className="mail-toolbar"><nav aria-label="Mail folders">{[['inbox',Inbox,'Inbox'],['sent',Send,'Sent']].map(([id,Icon,name])=>
      <button key={id} aria-current={folder===id?'page':undefined} disabled={!!busy} onClick={()=>load(id)}><Icon size={17}/>{name}</button>)}</nav>
      <div className="row"><Btn icon={PenLine} kind="primary" disabled={!!busy} onClick={()=>write()}>Compose</Btn>
        <IconButton icon={RefreshCw} label="Refresh mailbox" disabled={!!busy} onClick={()=>load()}/></div></div>
    {!compose && errors}{notice && <p role="status">{notice}</p>}
    <section className={'mail-workspace'+(selected?' mail-selected':'')}>
      <aside className="mail-list"><header><div><h2>{folderName}</h2><small>{account}</small></div><small>{list?.total?.toLocaleString()}</small></header>
        <label className="mail-filter"><Search size={15}/><input type="search" placeholder="Filter this page" aria-label="Filter this page" value={term} onChange={e=>search(e.target.value)}/></label>
        <div className="mail-rows">{rows.map(row=><button key={row.uid} className={'mail-row'+(row.unread?' unread':'')}
          aria-pressed={selected?.uid===row.uid} disabled={!!busy} onClick={()=>open(row)}>
          <span><strong>{person(folder==='sent'?row.to:row.from)}</strong><time>{when(row.date)}</time></span>
          <span>{row.subject || '(No subject)'}</span></button>)}
          {!rows.length && <p className="muted">{busy?'Loading messages…':term?'No matching messages.':'This folder is empty.'}</p>}</div>
        <footer><small>Page {pages.length}</small><div className="row">
          <IconButton label="Newer messages" icon={ChevronLeft} disabled={!!busy || pages.length<2} onClick={()=>load(folder,pages.slice(0,-1))}/>
          <IconButton label="Older messages" icon={ChevronRight} disabled={!!busy || !list?.older} onClick={()=>load(folder,[...pages,list.older])}/></div></footer>
      </aside>
      <article className="mail-reader">{selected ? <>
        <Btn icon={ArrowLeft} onClick={()=>{select(null);read(null);}} disabled={!!busy}>Back to {folderName}</Btn>
        <h2>{selected.subject || '(No subject)'}</h2><div className="mail-envelope"><strong>{message?.from?.name || person(selected.from)}</strong>
          <small>{message?.from?.address || selected.from}</small><small>To {selected.to} · {selected.date}</small></div>
        {message ? <><MessageBody message={message}/>
          {message.attachments?.map((a,i)=><Btn key={i} icon={Download} onClick={()=>saveBlob(new Blob([a.content],{type:a.mimeType}),a.filename || 'attachment')}>{a.filename || 'Attachment'}</Btn>)}
          <div><Btn icon={Reply} onClick={()=>write(true)}>Reply</Btn></div></> :
          <p role="status">{busy?'Opening message…':'The message could not be opened.'}</p>}</> :
        <div className="mail-idle"><MailOpen size={35} strokeWidth={1.35}/><h3>Select a message</h3><p>Read your {folderName.toLowerCase()} here.</p></div>}</article>
    </section><div className="mail-account"><small>Connected as {account}</small><Btn disabled={!!busy} onClick={()=>job('disconnect',async()=>{
      showList(await request('disconnect'));selectFolder('inbox');setPages(['']);search('');})}>Disconnect</Btn></div></>}
    {connect && <Modal title="Connect Gmail" onClose={()=>{if(!busy){setPassword('');setConnect(false);}}}>
      <form onSubmit={e=>{e.preventDefault();job('connect',async()=>{const pass=password;setPassword('');
        showList(await request('connect',{email,password:pass}));setConnect(false);});}}>
        <div className="form-body stack"><Label name="Google email"><input type="email" required autoFocus value={email} onChange={e=>setEmail(e.target.value)}/></Label>
          <Label name="Google app password"><input required type="password" autoComplete="off" value={password} onChange={e=>setPassword(e.target.value)}/></Label>
          <small>Use a Google app password with 2-Step Verification. Windows encrypts the connection on this computer.</small>
          <Btn icon={ExternalLink} onClick={()=>openLink('https://myaccount.google.com/apppasswords')}>Get an app password</Btn>{errors}</div>
        <footer><button className="btn primary" disabled={!!busy}>{busy?'Connecting…':'Connect account'}</button></footer></form></Modal>}
    {compose && <Modal wide title={compose.parent?'Reply':'New message'} subtitle={account} onClose={()=>{if(!busy)draft(null);}}>
      <form onSubmit={e=>{e.preventDefault();job('send',async()=>{await request('send',compose);draft(null);notify('Message sent.');});}}>
        <div className="form-body stack"><Label name="To"><input type="email" multiple required autoFocus value={compose.to} onChange={e=>draft({...compose,to:e.target.value})}/></Label>
          <Label name="Subject"><input maxLength={500} value={compose.subject} onChange={e=>draft({...compose,subject:e.target.value})}/></Label>
          <Label name="Message"><textarea required rows={10} maxLength={250000} value={compose.body} onChange={e=>draft({...compose,body:e.target.value})}/></Label>{errors}</div>
        <footer><Btn disabled={!!busy} onClick={()=>draft(null)}>Discard</Btn><button className="btn primary" disabled={!!busy || !compose.body.trim()}><Send size={15}/>{busy?'Sending…':'Send'}</button></footer>
      </form></Modal>}
  </div>;
}
