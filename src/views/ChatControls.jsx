import { parseWorkspaceLink } from '../workspaceLinks.mjs';
import React, { useLayoutEffect, useRef, useState } from 'react';
import { Bold, Italic, Underline, Strikethrough, Baseline, CaseSensitive, Link2 } from 'lucide-react';
import { reactionChoices, validFormat } from '../../functions/core/chat.mjs';
import { Btn, ErrorText, IconButton, Modal, openLink } from '../ui.jsx';

const favorites = ['👍', '❤️', '🎉', '😂'];
export function quickReactions(uid) {
  try {
    const saved = JSON.parse(localStorage.getItem('monexus.quickReactions.' + uid));
    if (Array.isArray(saved) && saved.length === 4 && new Set(saved).size === 4 &&
      saved.every(value => reactionChoices.some(([emoji]) => emoji === value))) return saved;
  } catch {}
  return favorites;
}

export function EmojiPicker({ quick, onPick, onSave, close, reaction }) {
  const [editing, edit] = useState(false), [slot, selectSlot] = useState(0);
  const [draft, change] = useState(quick), [query, search] = useState('');
  const matches = reactionChoices.filter(([emoji,name]) => (emoji + name.toLowerCase()).includes(query.trim().toLowerCase()));
  function choose(emoji) {
    if (!editing) { onPick(emoji); close(); return; }
    const next = [...draft], previous = next.indexOf(emoji);
    if (previous !== -1) next[previous] = next[slot];
    next[slot] = emoji;
    change(next); selectSlot((slot + 1) % next.length);
  }
  return <Modal title={editing ? 'Customize quick reactions' : reaction ? 'Add a reaction' : 'Insert emoji'} onClose={close}>
    <div className="form-body stack">
      {editing && <><small>Choose a slot, then pick its emoji.</small>
        <div className="emoji-slots">{draft.map((emoji,i) => <button key={i} aria-label={'Slot ' + (i+1) + ' ' + emoji}
          aria-pressed={i === slot} onClick={() => selectSlot(i)}>{emoji}</button>)}</div></>}
      <input type="search" aria-label="Find emoji" placeholder="Find emoji" value={query} onChange={e => search(e.target.value)}/>
      <div className="emoji-grid">{matches
        .map(([emoji,name]) => <button key={emoji} title={name} aria-label={name} onClick={() => choose(emoji)}>{emoji}</button>)}</div>
      {!matches.length && <small>No matching emoji.</small>}
    </div>
    <footer>{editing ? <Btn kind="primary" onClick={() => { onSave(draft); close(); }}>Save quick reactions</Btn>
      : reaction && <Btn onClick={() => { edit(true); search(''); }}>Customize quick reactions</Btn>}
      <Btn onClick={close}>Close</Btn></footer>
  </Modal>;
}

const art = [['heart','Sending love'], ['star','Gold star'], ['coffee','Coffee break'], ['plane','On its way'], ['confetti','Celebrate'], ['typing','Thinking'], ['sunrise','Good morning'], ['check','All done'], ['waves','Hello'], ['launch','Launching']];
export function MediaPicker({ initial, select, close }) {
  const upload = useRef(null);
  const [kind, choose] = useState(initial), [error, fail] = useState(''), [loading, load] = useState(false);
  const ext = kind === 'GIFs' ? 'gif' : 'png';
  const url = id => '/chat-media/' + id + '.' + ext;
  async function pick(id, name) {
    load(true); fail('');
    try {
      const response = await fetch(url(id));
      if (!response.ok) throw Error('Could not load this image.');
      const file = new File([await response.blob()], (ext === 'gif' ? 'GIF' : 'Sticker') + ' - ' + name + '.' + ext, { type: 'image/' + ext });
      select(file); close();
    } catch (e) { fail(e.message); load(false); }
  }
  return <Modal title="Stickers and GIFs" onClose={close}>
    <div className="form-body stack">
      <div className="chat-media-tabs">{['Stickers','GIFs'].map(tab => <button key={tab} disabled={loading}
        aria-pressed={tab === kind} onClick={() => choose(tab)}>{tab}</button>)}</div>
      <div className="chat-art-grid">{art.map(([id,name]) => <button key={id} disabled={loading} onClick={() => pick(id,name)}>
        <img src={url(id)} alt=""/><span>{name}</span></button>)}</div><ErrorText error={error}/>
    </div>
    <footer><Btn disabled={loading} onClick={() => upload.current.click()}>Choose your own {ext === 'gif' ? 'GIF' : 'sticker'}</Btn><input ref={upload} hidden type="file"
      accept={ext === 'gif' ? 'image/gif,.gif' : 'image/png,image/webp,image/jpeg'} onChange={e => {
        if (e.target.files[0]) { select(e.target.files[0]); close(); }
      }}/><Btn onClick={close}>Close</Btn></footer>
  </Modal>;
}

const tools = [['bold',Bold,'Bold'],['italic',Italic,'Italic'],['underline',Underline,'Underline'],
  ['strike',Strikethrough,'Strikethrough'],['accent',Baseline,'Accent color'],['large',CaseSensitive,'Large text'],['link',Link2,'Insert link']];
export function FormatBar({ apply, pressed }) {
  return <div className="chat-formatbar" role="toolbar" aria-label="Text formatting">{tools.map(([kind,Icon,label]) =>
    <IconButton key={kind} icon={Icon} label={label} aria-pressed={pressed(kind)}
      onMouseDown={e => e.preventDefault()} onClick={() => apply(kind)}/>)}</div>;
}

export function FormattedBody({ message, members, openReference }) {
  const { body } = message, marks = (message.formats || []).filter(m => validFormat(m, body.length));
  const links = Array.from(body.matchAll(/https?:\/\/[^\s<>]+/g), m => ({ start: m.index, end: m.index+m[0].length, href: m[0] }));
  const mentions = message.mentionAll ? Array.from(body.matchAll(/(?:^|\s)(@all)(?=$|[\s.,!?])/giu),
    m => ({start:m.index + m[0].length - 4,end:m.index + m[0].length})) : [];
  for (const id of (message.mentionAll ? [] : message.mentions || [])) {
    const name = members.find(m => m.id === id)?.name;
    if (!name) continue;
    const label = '@' + name;
    for (let at = body.indexOf(label); at !== -1; at = body.indexOf(label, at + label.length))
      mentions.push({ start: at, end: at + label.length });
  }
  const references = Array.from(body.matchAll(/monexus:\/\/[^\s<>]+/g), m=>({start:m.index,end:m.index+m[0].length,ref:parseWorkspaceLink(m[0])})).filter(r=>r.ref);
  const ranges = [...marks,...links,...mentions,...references];
  const bounds = [...new Set([0,body.length,...ranges.flatMap(r => [r.start,r.end])])].sort((a,b) => a-b);
  return <p>{bounds.slice(0,-1).map((start,i) => {
    const covers = r => r.start <= start && r.end > start;
    const reference = references.find(covers);
    if(reference) return reference.start === start && (openReference ? <button type="button" key={start} className="inline-chat-link workspace-reference"
      onClick={()=>openReference?.(reference.ref)}>{reference.ref.label}</button> : <strong key={start}>{reference.ref.label}</strong>);
    const styles = marks.filter(covers), href = styles.find(m => m.kind === 'link')?.href || links.find(covers)?.href;
    let node = body.slice(start,bounds[i+1]);
    if (mentions.some(covers)) node = <mark>{node}</mark>;
    if (href) node = <button type="button" title={href} className="inline-chat-link" onClick={() => openLink(href)}>{node}</button>;
    return <span key={start} className={styles.map(m => 'chat-text-' + m.kind).join(' ')}>{node}</span>;
  })}</p>;
}

export function MessageLine({ children, actions }) {
  const line = useRef(null), [beside, setBeside] = useState(false);
  useLayoutEffect(() => {
    const el = line.current, bubble = el.firstElementChild, bar = el.querySelector('.post-actions');
    if (!bar) return;
    const place = () => setBeside(el.clientWidth - bubble.offsetWidth >= bar.offsetWidth + 6);
    place();
    const observer = new ResizeObserver(place);
    for (const part of [el, bubble, bar]) observer.observe(part);
    return () => observer.disconnect();
  }, [!!actions]);
  return <div ref={line} className={'chat-message-line' + (beside ? ' beside' : '')} tabIndex={actions ? 0 : undefined}>
    <div className="chat-message-content">{children}</div>{actions}</div>;
}
