import React, { useEffect, useRef, useState } from 'react';
import { Send, X } from 'lucide-react';
import { newId } from '../../functions/core/model.mjs';
import { Avatar, ErrorText, useJob } from '../ui.jsx';

export function ChatAlert({ notice, person, close, open, reply }) {
  const [body,setBody] = useState(''), [hovered,hover] = useState(false), [focused,focus] = useState(false), job=useJob();
  const messageId=useRef(newId('msg')), dismiss=useRef(close);
  dismiss.current=close;
  useEffect(() => {
    if (hovered || focused || body || job.busy || job.error) return;
    const timer=setTimeout(() => dismiss.current(),14000); return () => clearTimeout(timer);
  },[hovered,focused,body,job.busy,job.error]);
  return <article className="chat-alert" onMouseEnter={() => hover(true)} onMouseLeave={() => hover(false)}>
    <button className="chat-alert-open" onClick={() => {open();close();}}>
      <Avatar person={person || {name:notice.title}}/><span><strong>{notice.title}</strong><small>{notice.body}</small></span>
    </button><button className="chat-alert-dismiss" aria-label="Dismiss message" onClick={close}><X size={15}/></button>
    <form onSubmit={e => {e.preventDefault(); if(body.trim()) job.run(async () => {await reply(body.trim(),messageId.current);close();});}}>
      <input aria-label="Quick reply" placeholder={'Message ' + (notice.conversation || notice.title)} value={body} maxLength={8000}
        onFocus={() => focus(true)} onBlur={() => focus(false)} onChange={e => setBody(e.target.value)}/>
      <button aria-label="Send reply" disabled={!body.trim() || job.busy}><Send size={16}/></button>
    </form><ErrorText error={job.error}/></article>;
}
