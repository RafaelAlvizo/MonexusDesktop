import {workspaceLink} from '../workspaceLinks.mjs';
import { attachmentType } from '../attachmentTypes.mjs';
import { quickMenu } from '../Navigation.jsx';
import { createPortal } from 'react-dom';
import {
  ChevronDown,
  ChevronRight,
  MessagesSquare, PanelLeftClose, PanelRightOpen,
  Eye,
  EyeOff,
  ExternalLink,
  Trash2,
  Phone,
  Video,
  CalendarPlus,
  Ellipsis, SmilePlus, Smile, Sticker, CaseSensitive, ImagePlay, X,
} from 'lucide-react';
import { PeoplePicker } from './Sharing.jsx';
import { PollForm, PollResult, Roster } from './ChatTools.jsx';
import { EmojiPicker, MediaPicker, FormatBar, FormattedBody, MessageLine, quickReactions } from './ChatControls.jsx';
import { shiftFormats, textChange, toggleFormat, trimChat } from '../chatFormatting.mjs';
import { conversationReactions, displayedReactions } from '../reactionQueue.mjs';
import { conversationOutbox } from '../chatOutbox.mjs';
import { trackViewedConversation } from '../viewedConversation.mjs';
import { validChatLink } from '../../functions/core/chat.mjs';
import AttachmentPreview, { MediaPlaceholder } from './AttachmentPreview.jsx';
import VoiceNote from './VoiceNote.jsx';
import React, { useEffect, useLayoutEffect, useState, useRef, useSyncExternalStore } from 'react';
import {
  Plus,
  Hash,
  Megaphone,
  Settings2,
  Send,
  Pin,
  Reply,
  Paperclip,
  Check as Tick,
  Minus,
  Clock3,
  UsersRound,
} from 'lucide-react';
import {
  ticketKey, channelActions,
  channelAllows,
  isAdmin,
  presenceLabel,
  newId,
} from '../../functions/core/model.mjs';
import {
  Avatar,
  Btn,
  IconButton,
  Modal,
  Label,
  Check,
  ErrorText,
  useJob, useViewRefresh,
  useLoad,
  Empty,
  Attachments,
  openLink,
} from '../ui.jsx';
import {reserveCallWindow} from '../native.mjs';

function ChannelCalls({api,ch,tell}) {
  const [rooms,setRooms]=useState([]);
  useEffect(()=>{
    let live=true, timer, checking=false;
    async function refresh(){
      if(!live || checking) return;
      checking=true;
      clearTimeout(timer);
      try {
        const list=await api.command('meeting.channel',{channel:ch.id});
        if(live) setRooms(list);
      } catch {
        if(live) setRooms([]);
      } finally {
        checking=false;
        if(live) timer=setTimeout(refresh,20000);
      }
    }
    refresh();
    window.addEventListener('focus',refresh);
    window.addEventListener('monexus-channel-call',refresh);
    return ()=>{live=false; clearTimeout(timer);window.removeEventListener('focus',refresh);window.removeEventListener('monexus-channel-call',refresh);};
  },[api,ch.id]);
  return rooms.length>0 && <div className="channel-calls">{rooms.map(room=>
    <div className="section-line" key={room.id}><span><Video size={16}/> {room.title}</span>
      <Btn kind="primary" icon={Phone} onClick={()=>{
        try {reserveCallWindow(room.id,room.title).open();} catch(e){tell(e.message);}
      }}>Join meeting</Btn></div>)}</div>;
}
function ChannelSettings({ api, initial, members, onClose, saved }) {
  const [c, set] = useState(
      initial
        ? { ...initial, users: Object.keys(initial.users || {}) }
        : {
            id: newId('ch'),
            name: '',
            kind: 'text',
            everyone: true,
            users: [api.uid],
            permissions: {
              post: 'member',
              react: 'member',
              pin: 'admin',
            },
          },
    ),
    job = useJob(),
    patch = (o) => set({ ...c, ...o });
  return (
    <Modal
      title={initial ? 'Channel settings' : 'Create channel'}
      onClose={onClose}
    >
      <div className="form-body scroll">
        <Label name="Channel name">
          <input
            value={c.name}
            onChange={(e) => patch({ name: e.target.value })}
          />
        </Label>
        <Label name="Channel type">
          <select
            value={c.kind}
            onChange={(e) =>
              patch({
                kind: e.target.value,
                permissions: {
                  ...c.permissions,
                  post: e.target.value === 'announcement' ? 'admin' : 'member',
                },
              })
            }
          >
            <option value="text">Text</option>
            <option value="announcement">Announcement</option>
          </select>
        </Label>
        <Check
          checked={c.everyone}
          onChange={(e) => patch({ everyone: e.target.checked })}
        >
          Visible to all workspace members
        </Check>
        {!c.everyone && (
          <PeoplePicker
            label="Selected members"
            options={members
              .filter((m) => m.active)
              .sort((a, b) => a.name.localeCompare(b.name))}
            value={c.users}
            change={(users) => patch({ users })}
          />
        )}
        {channelActions.map((k) => (
          <Label key={k} name={'Who can ' + k + '?'}>
            <select
              value={c.permissions[k]}
              onChange={(e) =>
                patch({
                  permissions: { ...c.permissions, [k]: e.target.value },
                })
              }
            >
              <option value="member">Channel members</option>
              <option value="admin">Workspace admins</option>
              <option value="none">Nobody</option>
            </select>
          </Label>
        ))}
        <ErrorText error={job.error} />
      </div>
      <footer>
        <Btn onClick={onClose}>Cancel</Btn>
        <Btn
          kind="primary"
          disabled={job.busy}
          onClick={() =>
            job.run(async () => {
              await api.command('channel.save', c);
              saved(c.id);
            })
          }
        >
          Save channel
        </Btn>
      </footer>
    </Modal>
  );
}
function PersonIcon({ person, state = 'Offline' }) {
  const Icon = { Online: Tick, Idle: Clock3, 'Do Not Disturb': Minus, 'In a meeting': Video }[state];
  return (
    <span className="chat-avatar">
      <Avatar person={person} small />
      <span
        className="presence-icon"
        data-state={state}
        role="img"
        aria-label={presenceLabel(state)}
        title={presenceLabel(state)}
      >
        {Icon && <Icon size={9} strokeWidth={3} />}
      </span>
    </span>
  );
}

function LocalFilePreview({ file }) {
  const [url, setUrl] = useState('');
  const { kind, mime } = attachmentType(file);
  useEffect(() => {
    if (!['image', 'video', 'audio'].includes(kind)) { setUrl(''); return; }
    const next = URL.createObjectURL(file.slice(0, file.size, mime));
    setUrl(next);
    return () => URL.revokeObjectURL(next);
  }, [file, kind, mime]);
  if (url && kind === 'video') return <video controls playsInline preload="metadata" src={url} aria-label={file.name}/>;
  if (url && kind === 'audio') return <audio controls preload="metadata" src={url} aria-label={file.name}/>;
  return url ? <img src={url} alt=""/> : null;
}

function LegacyMedia({ api, channel, message }) {
  const files = useLoad(
    () =>
      api.command('file.list', {
        scope: { kind: 'channel', container: channel, item: message.id },
      }),
    [api, channel, message.id, message.mediaVersion],
  );
  return (
    <>
      {(files.data?.items || []).map((file) => (
        <AttachmentPreview key={file.id} {...{ api, file }} />
      ))}
      {(files.loading || (!files.error && !files.data?.items?.length)) && <MediaPlaceholder />}
      <ErrorText error={files.error} />
    </>
  );
}
function MessageMedia({ api, channel, message }) {
  if (!message.indexedMedia) return <LegacyMedia {...{api,channel,message}}/>;
  const files = Object.values(message.mediaFiles || {});
  return <>{files.map(file => <AttachmentPreview key={file.id} {...{api,file}}/>)}
    {files.length < (message.attachmentCount || 1) && <MediaPlaceholder/>}</>;
}
function replySummary(message) {
  if (!message) return 'Original message unavailable';
  if (message.deleted) return 'Message deleted';
  const files=Object.values(message.mediaFiles || {}).map(f=>f.name).filter(Boolean);
  return [message.body, ...files, !files.length && message.hasMedia && 'Attachment',message.poll?.question].filter(Boolean).join(' · ') || 'Message';
}
function ReplyQuote({api,channel,id,known,members,onOpen}) {
  const loaded=useLoad(()=>known ? null : api.command('channel.message',{channel,id}),[api,channel,id,!!known]);
  const original=known || loaded.data;
  return <button className="quoted" disabled={!original} onClick={()=>onOpen(original)}>
    <strong>{members.find(p=>p.id===original?.by)?.name || 'Reply'}</strong> {loaded.loading && !original ? 'Loading message…' : replySummary(original).slice(0,180)}</button>;
}
const previews = new WeakMap();
function mergeHistory(previous, incoming) {
  return [...new Map([...previous, ...incoming].map(row => [row.id, row])).values()]
    .sort((a, b) => a.at - b.at || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}
function recentMessages(api) {
  if (!previews.has(api)) previews.set(api, new Map());
  return previews.get(api);
}
function Feed({
  api,
  ch,
  me,
  members,
  tell,
  configure,
  presence,
  meeting,
  onProfile,
  popOut,
  initialDraft,
  inboxMessage,
  saveDraft,
  channels,
  refreshChannels, boards, openReference,
}) {
  const [recent, setRecent] = useState(
      () => recentMessages(api).get(ch.id) || [],
    ),
    [poll, makePoll] = useState(false),
    [roster, showRoster] = useState(false),
    [typing, setTyping] = useState({}),
    [clock, tick] = useState(Date.now),
    typingWriter = useRef(null), clockOffset = useRef(0),
    [older, setOlder] = useState([]),
    [end, setEnd] = useState(false), historyGaps = useRef([]),
    [body, text] = useState(initialDraft?.body || ''),
    [formats, setFormats] = useState(initialDraft?.formats || []),
    [formatOpen, showFormat] = useState(!!initialDraft?.formats?.length),
    [activeStyles, setActiveStyles] = useState([]),
    [selection, setSelection] = useState([0, 0]),
    [link, setLink] = useState(null),
    [picker, setPicker] = useState(null),
    [quick, setQuick] = useState(() => quickReactions(me.id)),
    [artPicker, setArtPicker] = useState(''),
    [tags, setTags] = useState(initialDraft?.tags || []),
    [caret, setCaret] = useState(-1),
    [choice, setChoice] = useState(0),
    [reply, to] = useState(null),
    [files, setFiles] = useState([]),
    [recording, setRecording] = useState(false),
    [editing, setEditing] = useState(null),
    [deleting, confirmDelete] = useState(null),
    [media, showMedia] = useState(''),
    [forwarding, setForwarding] = useState(null),
    [destination, chooseDestination] = useState(''),
    [dragging, setDragging] = useState(false),
    [pinned, onlyPins] = useState(false),
    [historyState, setHistoryState] = useState('loading'),
    [historyAttempt, retryHistory] = useState(0),
    [liveHistory, setLiveHistory] = useState(false),
    [openedPost, setOpenedPost] = useState(null), [original,showOriginal]=useState(null),
    job = useJob();
  const outbox = conversationOutbox(api, ch.id);
  const reactionQueue = conversationReactions(api, ch.id);
  const optimisticReactions = useSyncExternalStore(reactionQueue.subscribe, reactionQueue.snapshot);
  const outgoing = useSyncExternalStore(outbox.subscribe, outbox.snapshot);
  const stream = useRef(null),
    follow = useRef(true),
    openedElement = useRef(null),
    scrolledTo = useRef(null),
    composer = useRef(null);
  useEffect(() => {
    composer.current?.focus();

  }, [ch.id]);
  useEffect(() => { saveDraft?.({body, tags, formats}); }, [body, tags, formats]);
  useEffect(() => {
    const key = 'monexus.quickReactions.' + me.id;
    const sync = e => { if (e.key === key) setQuick(quickReactions(me.id)); };
    window.addEventListener('storage', sync);
    return () => window.removeEventListener('storage', sync);
  }, [me.id]);
  const query =
    caret < 0 ? null : body.slice(0, caret).match(/(?:^|\s)@([^@\s]*)$/u);
  const candidates = query
    ? [{id:'@all',name:'all'},...members]
        .filter(
          (m) =>
            (m.id === '@all' || channelAllows(ch, m)) &&
            !tags.some(tag => tag.id === m.id && (tag.end <= caret - query[1].length - 1 || tag.start >= caret)) &&
            m.name.toLowerCase().includes(query[1].toLowerCase()),
        )
        .slice(0, 8)
    : [];
  const slash = caret < 0 ? null : body.slice(0,caret).match(/(?:^|\s)\/([a-z0-9-]*)$/i);
  const term=slash?.[1].replaceAll('-','').toUpperCase();
  const matches = term===undefined ? [] : boards.filter(b=>b.prefix.startsWith(term) || term.startsWith(b.prefix));
  const boardIds=matches.map(b=>b.id).join(',');
  const suggestions=useLoad(async()=> (await Promise.all(matches.map(async b=>(await api.boardReferences(b)).map(t=>({
    key:ticketKey(b,t), title:t.values.title,link:workspaceLink('ticket',[b.id,t.id],ticketKey(b,t))
  }))))).flat(),[api,boardIds]);
  const tickets = slash ? (suggestions.data || []).filter(t=>t.key.replaceAll('-','').startsWith(term) ||
    t.key.replace(/-0*/,'').startsWith(term)) : [];
  const pickTicket = t=>{insert(t.link+' ',caret-slash[1].length-1,caret);setCaret(-1);};
  function editBody(next, caretAfter, replacement) {
    const change = replacement || textChange(body, next, caretAfter);
    const { start, end, nextEnd: tail } = change;
    setFormats(shiftFormats(formats, change, activeStyles));
    setTags(
      tags.flatMap((tag) =>
        tag.end <= start
          ? [tag]
          : tag.start >= end
            ? [
                {
                  ...tag,
                  start: tag.start + tail - end,
                  end: tag.end + tail - end,
                },
              ]
            : [],
      ),
    );
    text(next);
    if (next.trim()) typingWriter.current?.update();
    else typingWriter.current?.clear();
    setChoice(0);
  }
  function selectRange(start, end = start) {
    requestAnimationFrame(() => {
      composer.current?.focus();
      composer.current?.setSelectionRange(start, end);
      setSelection([start,end]);
    });
  }
  function insert(value, start = composer.current.selectionStart, end = composer.current.selectionEnd) {
    const nextEnd = start + value.length;
    editBody(body.slice(0,start) + value + body.slice(end), nextEnd, { start,end,nextEnd });
    selectRange(nextEnd);
  }
  function format(kind) {
    const { selectionStart: start, selectionEnd: end } = composer.current;
    if (kind === 'link') { setLink({start, end, href: ''}); return; }
    if (start === end) setActiveStyles(old => old.includes(kind) ? old.filter(k => k !== kind) : [...old,kind]);
    else setFormats(toggleFormat(formats,start,end,kind));
    selectRange(start,end);
  }
  function tagPerson(person) {
    const start = caret - query[1].length - 1;
    const label = '@' + person.name;
    const next = body.slice(0, start) + label + ' ' + body.slice(caret);
    const delta = next.length - body.length;
    setFormats(shiftFormats(formats,{ start, end: caret, nextEnd: start + label.length + 1 },activeStyles));
    setTags([
      ...tags.filter((t) => t.end <= start),
      { id: person.id, start, end: start + label.length },
      ...tags
        .filter((t) => t.start >= caret)
        .map((t) => ({ ...t, start: t.start + delta, end: t.end + delta })),
    ]);
    text(next);
    setCaret(-1);
    requestAnimationFrame(() => {
      const el = composer.current;
      el?.focus();
      el?.setSelectionRange(start + label.length + 1, start + label.length + 1);
    });
  }
  useEffect(() => {
    typingWriter.current = api.typing(ch.id);
    const off = api.watchTyping(ch.id, rows => { tick(Date.now() + clockOffset.current); setTyping(rows); }, tell);
    const offClock = api.watchClock(offset => { clockOffset.current = offset; });
    return () => {
      off();
      offClock();
      typingWriter.current.clear();
    };
  }, [api, ch.id]);
  useEffect(() => {
    const expires = Object.values(typing).map(at => at + 6000).filter(at => at > clock);
    if (!expires.length) return;
    const timer = setTimeout(() => tick(Date.now() + clockOffset.current),Math.max(1, Math.min(...expires) - Date.now() - clockOffset.current));
    return () => clearTimeout(timer);
  },[typing,clock]);
  const typingNames = members
    .filter((m) => m.id !== me.id && typing[m.id] > clock - 6000)
    .map((m) => m.name);
  const latest = recent[recent.length - 1]?.id;
  const acknowledged = useRef('');
  useEffect(() => {
    if (!latest || pinned || historyState !== 'ready') return;
    let pending = false, live = true, retry;
    const acknowledge = () => {
      if (!live || document.hidden || !document.hasFocus() || pending || latest === acknowledged.current) return;
      const el = stream.current;
      if (!el || Math.abs(el.scrollTop) > 8) return;
      pending = true;
      api.command('channel.read', { channel: ch.id, id: latest })
        .then(() => { if (live) acknowledged.current = latest; })
        .catch(() => { if (live) retry = setTimeout(acknowledge, 5000); })
        .finally(() => { pending = false; });
    };
    const frame = requestAnimationFrame(acknowledge);
    const el = stream.current;
    el?.addEventListener('scroll', acknowledge);
    window.addEventListener('focus', acknowledge);
    document.addEventListener('visibilitychange', acknowledge);
    return () => {
      live = false; clearTimeout(retry); cancelAnimationFrame(frame);
      el?.removeEventListener('scroll', acknowledge);
      window.removeEventListener('focus', acknowledge);
      document.removeEventListener('visibilitychange', acknowledge);
    };
  }, [api, ch.id, latest, pinned, historyState]);
  const [pinLimit, setPinLimit] = useState(50);
  useEffect(() => {
    setHistoryState('loading');
    setRecent(pinned ? [] : recentMessages(api).get(ch.id) || []);
    return api.watchMessages(
      ch.id,
      (rows, live) => {
        setHistoryState('ready');
        setLiveHistory(live);
        if (!pinned) {
          const cache = recentMessages(api);
          const first = rows[0];
          if (first) {
            const previous = cache.get(ch.id) || [];
            const last = previous.at(-1);
            if (last && rows.length >= 50 && (last.at < first.at || (last.at === first.at && last.id < first.id))) {
              historyGaps.current.push({before:first,after:last});
            }
            const displaced = previous.filter(m => m.at < first.at || (m.at === first.at && m.id < first.id));
            if (displaced.length) setOlder(previous => mergeHistory(previous, displaced));
          }
          cache.delete(ch.id);
          cache.set(ch.id, rows);
          if (cache.size > 20) cache.delete(cache.keys().next().value);
        }
        setRecent(rows);
      },
      (e) => {
        if (String(e?.code || e?.message).toLowerCase().includes('permission')) {
          refreshChannels();
          recentMessages(api).delete(ch.id);
          setRecent([]); setOlder([]); setOpenedPost(null); historyGaps.current = [];
        }
        setLiveHistory(false);
        setHistoryState(e?.message || 'Could not load messages.');
      },
      { pinned, limit: pinLimit },
    );
  }, [api, ch.id, pinned, pinLimit, historyAttempt]);
  const olderIds = older.map((m) => m.id).join(',');
  const historySubscriptions = useRef(new Map());
  useEffect(() => () => {
    for (const unsubscribe of historySubscriptions.current.values()) unsubscribe();
    historySubscriptions.current.clear();
  }, [api,ch.id]);
  useEffect(() => {
    const ids = new Set(olderIds && liveHistory && !pinned ? olderIds.split(',') : []);
    const active = historySubscriptions.current;
    for (const [id,unsubscribe] of active) if (!ids.has(id)) { unsubscribe(); active.delete(id); }
    for (const id of ids) if (!active.has(id)) active.set(id,api.watchMessage(ch.id,id,
      message => setOlder(xs => message ? xs.map(x => x.id === id ? {...message,id} : x) : xs.filter(x => x.id !== id)),
      error => {
        if (String(error.code || error.message).toLowerCase().includes('permission')) { setOlder([]); refreshChannels(); }
        tell(error);
      }));
  }, [api,ch.id,olderIds,liveHistory,pinned]);
  const inboxPost = !pinned && historyState === 'ready' && openedPost && openedPost.id === inboxMessage?.id ? [openedPost] : [];
  const confirmed = new Map([...inboxPost, ...(pinned ? [] : older), ...recent].map(m => [m.id, m]));
  useEffect(() => { reactionQueue.observe(confirmed); }, [recent, older, openedPost, pinned, reactionQueue]);
  function react(id, emoji) {
    const row = confirmed.get(id);
    if (row) reactionQueue.toggle(row, emoji, tell);
  }
  const all = [...confirmed.values()];
  const deliveries = new Map();
  if (!pinned) for (const item of outgoing) {
    deliveries.set(item.message.id, item);
    if (!confirmed.has(item.message.id)) all.push(item.message);
  }
  all.sort((a,b) => a.at - b.at || a.id.localeCompare(b.id));
  useLayoutEffect(() => {
    if (follow.current && stream.current) stream.current.scrollTop = 0;
  }, [all.at(-1)?.id]);
  useEffect(() => { if (!pinned) outbox.observe(recent); }, [recent, pinned, outbox]);
  const can = (k) => channelAllows(ch, me, k);
  const hasTarget = [...older, ...recent].some(post => post.id === inboxMessage?.id);
  useEffect(() => {
    if (!inboxMessage || pinned || hasTarget || historyState !== 'ready') return;
    let active = true;
    api.command('channel.message', { channel: ch.id, id: inboxMessage.id })
      .then(post => { if (active) setOpenedPost(post); })
      .catch(error => { if (active) { setOpenedPost(null); tell(error); } });
    return () => { active = false; };
  }, [api, ch.id, inboxMessage, pinned, hasTarget, historyState]);
  useEffect(() => {
    if (inboxMessage && scrolledTo.current !== inboxMessage && openedElement.current && historyState === 'ready') {
      openedElement.current.scrollIntoView({ block: 'center' });
      scrolledTo.current = inboxMessage;
    }
  }, [inboxMessage, historyState, openedPost, hasTarget]);
  const command = (op, p) =>
    job.run(() => api.command('channel.' + op, { channel: ch.id, ...p }));
  function post() {
    if (recording || (!body.trim() && !files.length)) return;
    const content = trimChat(body, formats);
    if (content.formats.length > 256) {
      job.setError('Use fewer formatting changes in this message, or split it into two messages.');
      return;
    }
    job.setError('');
    follow.current = true;
    onlyPins(false);
    if (files.length > 100) { job.setError('Send up to 100 attachments per message.'); return; }
    outbox.send({ ...content, reply: reply?.id || '',
      mentionAll:/(?:^|\s)@all(?=$|[\s.,!?])/iu.test(content.body),
      mentions: [...new Set(tags.filter(t => t.id !== '@all').map(t => t.id))] }, files);
    typingWriter.current?.clear();
    text(''); setTags([]); setFormats([]); setActiveStyles([]);
    setCaret(-1); to(null); setFiles([]);
    composer.current?.focus();
  }
  const rosterMembers = members.filter(person => channelAllows(ch, person));
  const peer = ch.kind === 'direct' && rosterMembers.find(person => person.id !== me.id);
  const forwardPeers = members.filter(m => m.active && m.id !== me.id && m.id !== peer?.id);
  const messageRows = React.useMemo(() => all
          .filter((m) => !pinned || m.pinned)
          .map((row, i, shown) => {
            const pending = optimisticReactions.get(row.id);
            const m = pending ? { ...row, reactions: displayedReactions(row.reactions, pending, me.id) } : row;
            const delivery = deliveries.get(m.id);
            const replyTo = () => { to(m); composer.current?.focus(); };
            const actions = () => [
              can('post') && {label:'Reply', run:replyTo},
              {label:'Copy', run:async () => {
                try { await navigator.clipboard.writeText(m.body || replySummary(m)); tell('Copied.'); }
                catch { tell('Could not copy this message. Check clipboard access.'); }
              }},
              {label: 'Forward message', run: () => { chooseDestination(''); setForwarding({id:m.id,key:newId('msg')}); }},
              {label: 'Message attachments', run: () => showMedia(media === m.id ? '' : m.id)},
              m.by === me.id && {label: 'Edit message', run: () => setEditing({
                id: m.id, body: m.body || '', formats: m.formats || [], rev: m.editRev || 0 })},
              can('pin') && {label: m.pinned ? 'Unpin' : 'Pin', run: () => command('pin', { id: m.id, value: !m.pinned })},
              (m.by === me.id || isAdmin(me)) && {label: 'Delete message for everyone', run: () => confirmDelete(m.id)},
            ];
            const person = members.find((x) => x.id === m.by);
            const previous = shown[i - 1];
            const grouped = !pinned && previous?.by === m.by && m.at - previous.at < 5 * 60000 &&
              new Date(m.at).toDateString() === new Date(previous.at).toDateString() && !m.pinned && !m.editedAt;
            return (
              <React.Fragment key={m.id}>
                {(!i ||
                  new Date(shown[i - 1].at).toDateString() !==
                    new Date(m.at).toDateString()) && (
                  <div className="chat-day">
                    {new Date(m.at).toLocaleDateString(undefined, {
                      weekday: 'short',
                      month: 'short',
                      day: 'numeric',
                      year: 'numeric',
                    })}
                  </div>
                )}
                <article
                  onContextMenu={e => {
                    if (e.defaultPrevented || e.target.closest('input,textarea,[contenteditable=true]')) return;
                    if (m.deleted || delivery) e.preventDefault();
                    else quickMenu(e, actions());
                  }}
                  ref={inboxMessage?.id === m.id ? openedElement : null}
                  className={
                    'post chat-message ' + (grouped ? 'grouped ' : '') + (m.by === me?.id ? 'own ' : '') + (inboxMessage?.id === m.id ? 'inbox-message' : '')
                  }
                  key={m.id}
                >
                  {grouped ? <span className="sr-only">{person?.name || 'Member'} · {new Date(m.at).toLocaleTimeString()}</span> : <div className="row">
                    <button className="person-link row" disabled={!person} onClick={() => onProfile(person)}>
                      <PersonIcon person={person} state={presence[m.by]} />
                      <strong>{person?.name || 'Member'}</strong>
                    </button>
                    <small>
                      {new Date(m.at).toLocaleTimeString([], {
                        hour: 'numeric',
                        minute: '2-digit',
                      })}
                    </small>
                    {m.editedAt && !m.deleted && <small>Edited</small>}
                    {m.pinned && <Pin size={13} />}
                  </div>}
                  {m.deleted ? (
                    <p className="deleted-post">Message deleted</p>
                  ) : (
                    <>
                      <MessageLine actions={!delivery && <div className="post-actions" role="toolbar" aria-label="Message actions">
                        {can('post') && <IconButton icon={Reply} label="Reply" onClick={replyTo}/>}
                        {can('react') && <>
                          {quick.map(emoji => <button className="quick-emoji" key={emoji} aria-label={'React ' + emoji}
                            aria-pressed={!!m.reactions?.[emoji]?.[me.id]} onClick={() => react(m.id, emoji)}>{emoji}</button>)}
                          <IconButton icon={SmilePlus} label="More reactions" onClick={() => setPicker({ message: m.id })}/>
                        </>}
                        <IconButton icon={Ellipsis} label="More message actions" onClick={event => {
                          const rect = event.currentTarget.getBoundingClientRect();
                          quickMenu({preventDefault: () => {}, clientX: rect.left, clientY: rect.bottom}, actions());
                        }}/>
                      </div>}>
                      {m.reply && <ReplyQuote api={api} channel={ch.id} id={m.reply} known={all.find(x=>x.id===m.reply)} members={members} onOpen={showOriginal}/>}
                      {m.forwarded && <small>Forwarded</small>}
                      {m.body && <FormattedBody message={m} members={members} openReference={openReference} />}
                      {m.poll && (
                        <PollResult
                          poll={m.poll}
                          me={me}
                          enabled={!delivery && can('react')}
                          vote={(choice) =>
                            job.run(() =>
                              api.command('channel.vote', {
                                channel: ch.id,
                                id: m.id,
                                choice,
                              }),
                            )
                          }
                        />
                      )}
                      {delivery?.files.map((file,i) => <div key={i} className="outgoing-file"><LocalFilePreview file={file}/>
                        <small><Paperclip size={14}/> {file.name}</small></div>)}
                      {m.hasMedia && !delivery?.files.length && media !== m.id && (
                        <MessageMedia api={api} channel={ch.id} message={m} />
                      )}
                      {(!m.mentionAll && m.mentions || [])
                        .filter(
                          (k) =>
                            !m.body?.includes(
                              '@' + members.find((p) => p.id === k)?.name,
                            ),
                        )
                        .map((k) => (
                          <span className="chip type-design" key={k}>
                            @{members.find((p) => p.id === k)?.name}
                          </span>
                        ))}
                      {(m.links || []).map((u) => (
                        <button
                          className="text-btn"
                          key={u}
                          onClick={() => openLink(u)}
                        >
                          {u}
                        </button>
                      ))}
                      </MessageLine>
                      {delivery && delivery.phase !== 'sent' && <div className="message-delivery">
                        <span role="status">{({sending:'sending...', uploading:'Uploading ' + delivery.progress + '%',
                          failed:'Not sent', uploadFailed:'Attachment upload failed'})[delivery.phase]}</span>
                        {(delivery.phase === 'failed' || delivery.phase === 'uploadFailed') && <>
                          {delivery.error && <small>{delivery.error}</small>}
                          <button onClick={() => outbox.retry(m.id)}>Retry</button>
                          {delivery.phase === 'failed' && <button onClick={() => outbox.dismiss(m.id)}>Dismiss</button>}
                        </>}
                      </div>}
                      {Object.entries(m.reactions || {}).some(([,users]) => Object.keys(users).length > 0) && (
                        <div className="reaction-counts" aria-label="Message reactions">
                          {Object.entries(m.reactions).filter(([,users]) => Object.keys(users).length > 0)
                            .map(([emoji,users]) => <button key={emoji} disabled={!can('react')}
                              title={Object.keys(users).map(id => members.find(person => person.id === id)?.name || 'Member').join(', ')}
                              aria-pressed={!!users[me.id]} aria-label={emoji + ', ' + Object.keys(users).length + ' reactions'}
                              onClick={() => react(m.id, emoji)}>{emoji} {Object.keys(users).length}</button>)}
                        </div>)}
                      {media === m.id && (
                        <Attachments
                          api={api}
                          scope={{
                            kind: 'channel',
                            container: ch.id,
                            item: m.id,
                          }}
                          canAdd={m.by === me?.id && can('post')}
                        />
                      )}
                    </>
                  )}
                </article>
              </React.Fragment>
            );
          }),
    [recent, older, openedPost, outgoing, optimisticReactions, pinned, historyState, inboxMessage, quick, media,
      api, ch, me, members, presence, tell, onProfile, job.busy]);
  return (
    <div className={'feed' + (dragging ? ' file-drop-active' : '')}
      onDragOver={e => { if (e.dataTransfer.types.includes('Files')) { e.preventDefault(); e.dataTransfer.dropEffect = can('post') ? 'copy' : 'none'; setDragging(can('post')); } }}
      onDragLeave={e => { if (!e.currentTarget.contains(e.relatedTarget)) setDragging(false); }}
      onDrop={e => { if (!e.dataTransfer.types.includes('Files')) return; e.preventDefault(); setDragging(false);
        if (can('post')) { const dropped = Array.from(e.dataTransfer.files); setFiles(old => [...old,...dropped]); composer.current?.focus(); } }}>
      {dragging && <div className="file-drop-hint">Drop files to attach</div>}
      <div className="section-line">
        <h2>
          {ch.kind === 'direct' ? (
            <UsersRound size={20} />
          ) : ch.kind === 'announcement' ? (
            <Megaphone size={20} />
          ) : (
            <Hash size={20} />
          )}{' '}
          {peer ? <button className="person-link" onClick={() => onProfile(peer)}>{ch.name}</button> : ch.name}
        </h2>
        <div className="row wrap">
          <Btn
            aria-label="Channel members"
            icon={UsersRound}
            onClick={() => showRoster(true)}
          >{rosterMembers.length} {rosterMembers.length === 1 ? 'member' : 'members'}</Btn>
          {popOut && <IconButton icon={ExternalLink} label="Open conversation in new window"
            onClick={() => popOut('channels', { channel: ch.id }, ch.name)} />}
          <Btn icon={Phone} onClick={() => meeting(ch, 'now')}>
            Call
          </Btn>
          <IconButton
            icon={CalendarPlus}
            label="Schedule a meeting"
            onClick={() => meeting(ch, 'schedule')}
          />
          {configure && (
            <IconButton
              icon={Settings2}
              label="Channel settings"
              onClick={configure}
            />
          )}
          <Btn
            kind={pinned ? 'tinted' : ''}
            icon={Pin}
            onClick={() => onlyPins(!pinned)}
          >
            Pinned
          </Btn>
        </div>
      </div>
      {ch.kind !== 'direct' && <ChannelCalls {...{api,ch,tell}}/>}
      {pinned && recent.length === pinLimit && (
        <Btn onClick={() => setPinLimit((n) => n + 50)}>
          Load more pinned posts
        </Btn>
      )}
      {!pinned && (recent.length >= 50 || older.length > 0) && (!end || historyGaps.current.length > 0) && (
        <Btn
          disabled={job.busy}
          onClick={() =>
            job.run(async () => {
              const gap = historyGaps.current.at(-1);
              const first = gap?.before || older[0] || recent[0],
                p = await api.command('channel.older', {
                  channel: ch.id,
                  id: first.id,
                  at: first.at,
                });
              setOlder(previous => mergeHistory(p, previous));
              if (gap) {
                if (p.length < 50 || p[0].at < gap.after.at || (p[0].at === gap.after.at && p[0].id <= gap.after.id))
                  historyGaps.current = historyGaps.current.filter(g => g !== gap);
                else gap.before = p[0];
              } else setEnd(p.length < 50);
            })
          }
        >
          Load earlier posts
        </Btn>
      )}
      <div
        className="feed-posts"
        ref={stream}
        onScroll={(e) => {
          follow.current = Math.abs(e.currentTarget.scrollTop) < 80;
        }}
      >
        <div className="feed-history">
        {all.length > 0 && !['ready','loading'].includes(historyState) && <div role="status"><ErrorText error={historyState}/>
          <Btn onClick={() => retryHistory(n => n + 1)}>Retry messages</Btn></div>}
        {messageRows}
        {!all.some((m) => !pinned || m.pinned) && (
          historyState === 'ready' ? <Empty>{pinned ? 'No pinned posts.' : 'No messages yet.'}</Empty>
          : historyState === 'loading' ? <Empty>Loading messages…</Empty>
          : <div role="alert"><ErrorText error={historyState} /><Btn onClick={() => retryHistory(n => n + 1)}>Retry messages</Btn></div>
        )}
        </div>
      </div>
          <small role="status" className="typing-indicator">
            {typingNames.length
              ? typingNames.join(', ') +
                (typingNames.length === 1 ? ' is typing…' : ' are typing…')
              : ''}
          </small>
      {can('post') && (
        <div className="composer" onPaste={event => {
          const clip = event.clipboardData;
          let pasted = Array.from(clip.files);
          if (!pasted.length) pasted = Array.from(clip.items).filter(item => item.kind === 'file').map(item => item.getAsFile()).filter(Boolean);
          if (!pasted.length) return;
          event.preventDefault();
          setFiles(current => [...current, ...pasted]);
          composer.current?.focus();
        }}>
          {reply && (
            <button className="quoted" onClick={() => to(null)}>
              Replying to {members.find(p=>p.id===reply.by)?.name || 'teammate'} · {replySummary(reply).slice(0,100)} ×
            </button>
          )}
          {slash && <div className="mention-results ticket-results" role="listbox" aria-label="Board tickets">
            {tickets.map((t,i)=><button type="button" key={t.link} role="option" aria-selected={i===choice%tickets.length}
              onMouseDown={e=>e.preventDefault()} onClick={()=>pickTicket(t)}><strong>{t.key}</strong> {t.title}</button>)}
            {!tickets.length && <small>{suggestions.loading?'Finding tickets…':suggestions.error || 'No matching board tickets'}</small>}
          </div>}
          {candidates.length > 0 && (
            <div
              className="mention-results"
              role="listbox"
              aria-label="Mention teammate"
            >
              {candidates.map((m, i) => (
                <button
                  type="button"
                  role="option"
                  aria-selected={i === choice % candidates.length}
                  key={m.id}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => tagPerson(m)}
                >
                  {m.id === '@all' ? <UsersRound size={18}/> : <PersonIcon person={m} state={presence[m.id]} />}
                  {m.id === '@all' ? '@all' : m.name}
                  <small>{m.id === '@all' ? 'Everyone in this chat' : m.email}</small>
                </button>
              ))}
            </div>
          )}
          {formatOpen && <FormatBar apply={format} pressed={kind => selection[0] === selection[1]
            ? activeStyles.includes(kind)
            : formats.some(m => m.kind === kind && m.start <= selection[0] && m.end >= selection[1])}/>}
          <textarea
            rows={2}
            aria-label="Message"
            ref={composer}
            placeholder={
              'Message ' +
              (ch.kind === 'direct' ? '' : '#') +
              ch.name +
              ' · @ mention · / ticket'
            }
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing) return;
              if (formatOpen && (e.ctrlKey || e.metaKey) && ['b','i','u'].includes(e.key.toLowerCase())) {
                e.preventDefault(); format({b:'bold',i:'italic',u:'underline'}[e.key.toLowerCase()]); return;
              }
              if (tickets.length && !e.shiftKey && ['ArrowDown','ArrowUp','Tab','Enter','Escape'].includes(e.key)) {
                e.preventDefault(); if(e.key==='Escape') setCaret(-1);
                else if(e.key.startsWith('Arrow')) setChoice((choice+tickets.length+(e.key==='ArrowDown'?1:-1))%tickets.length);
                else pickTicket(tickets[choice%tickets.length]); return;
              }
              if (candidates.length && !e.shiftKey) {
                const index = choice % candidates.length;
                if (['ArrowDown', 'ArrowUp'].includes(e.key)) {
                  e.preventDefault();
                  setChoice(
                    (index +
                      candidates.length +
                      (e.key === 'ArrowDown' ? 1 : -1)) %
                      candidates.length,
                  );
                  return;
                }
                if (e.key === 'Escape') {
                  e.preventDefault();
                  setCaret(-1);
                  return;
                }
                if (e.key === 'Enter' || e.key === 'Tab') {
                  e.preventDefault();
                  tagPerson(candidates[index]);
                  return;
                }
              }
              if (
                e.key === 'Enter' &&
                !e.shiftKey &&
                !e.nativeEvent.isComposing
              ) {
                e.preventDefault();
                post();
              }
            }}
            value={body}
            maxLength={8000}
            onSelect={(e) => {
              setSelection([e.currentTarget.selectionStart,e.currentTarget.selectionEnd]);
              if (
                e.currentTarget.selectionStart === e.currentTarget.selectionEnd
              )
                setCaret(e.currentTarget.selectionStart);
              else setCaret(-1);
            }}
            onChange={(e) => {
              editBody(e.target.value, e.target.selectionStart);
              setCaret(e.target.selectionStart);
            }}
          />
          {formats.length > 0 && <div className="chat-format-preview" aria-label="Formatted preview">
            <small>Preview</small><FormattedBody message={{body, formats, mentions: tags.map(t => t.id)}} members={members}/></div>}
          {files.map((file, index) => <div className="chat-file-draft" key={index}><LocalFilePreview file={file}/>
            <span>{file.name}</span><IconButton icon={X} label="Remove attachment" onClick={() => setFiles(current => current.filter((_, i) => i !== index))}/></div>)}

          <div className="row wrap composer-tools">
            {!recording && <>
            <IconButton icon={CaseSensitive} label="Formatting" aria-pressed={formatOpen}
              onClick={() => { showFormat(!formatOpen); if (formatOpen) setActiveStyles([]); composer.current?.focus(); }}/>
            <IconButton icon={Smile} label="Insert emoji" onClick={() => setPicker({ start: composer.current.selectionStart, end: composer.current.selectionEnd })}/>
            <IconButton icon={Sticker} label="Stickers" onClick={() => setArtPicker('Stickers')}/>
            <IconButton icon={ImagePlay} label="GIFs" onClick={() => setArtPicker('GIFs')}/>
            <Btn onClick={() => makePoll(true)}>Poll</Btn>
            <label className="btn compact">
              <Paperclip size={14} />
              Attach
              <input
                hidden
                type="file" multiple
                onChange={(e) => { const picked = Array.from(e.target.files); setFiles(current => [...current, ...picked]); e.target.value = ''; }}
              />
            </label>
            </>}
            <VoiceNote uid={me.id} busy={recording} setBusy={setRecording} fail={job.setError}
              attach={file => setFiles(current => [...current, file])}/>
            <Btn
              kind="primary"
              icon={Send}
              title="Send (Enter). Shift+Enter for a new line."
              disabled={recording || !(body.trim() || files.length)}
              onClick={post}
            >
              Send
            </Btn>
          </div>
        </div>
      )}
      {original && <Modal title="Replied-to message" subtitle={members.find(p=>p.id===original.by)?.name} onClose={()=>showOriginal(null)}>
        <div className="form-body scroll">{original.deleted?'Message deleted':<>
          <FormattedBody message={{...original,body:original.body || ''}} {...{members,openReference}}/>
          {original.poll && <PollResult poll={original.poll} me={me} enabled={false}/>}
          {original.hasMedia && <MessageMedia api={api} channel={ch.id} message={original}/>}</>}</div></Modal>}
      {forwarding && <Modal title="Forward message" subtitle={ch.name} onClose={() => { if (!job.busy) setForwarding(null); }}>
        <div className="form-body"><Label name="Send to"><select autoFocus value={destination}
          disabled={job.busy} onChange={e => chooseDestination(e.target.value)}>
          <option value="">Choose a conversation</option>
          <optgroup label="Channels">{channels.filter(c => c.id !== ch.id && c.kind !== 'direct' && channelAllows(c,me,'post'))
            .map(c => <option key={c.id} value={'channel/'+c.id}>{c.name}</option>)}</optgroup>
          <optgroup label="Direct messages">{forwardPeers.map(m => <option key={m.id} value={'peer/'+m.id}>{m.name}</option>)}</optgroup>
        </select></Label><ErrorText error={job.error}/></div>
        <footer><Btn disabled={job.busy} onClick={() => setForwarding(null)}>Cancel</Btn>
          <Btn kind="primary" disabled={job.busy || !destination} onClick={() => job.run(async () => {
            const [kind,target] = destination.split('/');
            const channel = kind === 'peer' ? (await api.command('channel.direct',{target})).id : target;
            await api.command('channel.forward',{sourceChannel:ch.id,sourceId:forwarding.id,channel,id:forwarding.key});
            setForwarding(null); tell('Message forwarded.');
          })}>{job.busy ? 'Forwarding…' : 'Forward'}</Btn></footer></Modal>}
      {picker && <EmojiPicker quick={quick} reaction={!!picker.message} close={() => setPicker(null)}
        onPick={emoji => picker.message ? react(picker.message, emoji) : insert(emoji,picker.start,picker.end)}
        onSave={values => { localStorage.setItem('monexus.quickReactions.' + me.id, JSON.stringify(values)); setQuick(values); }}/>}
      {artPicker && <MediaPicker initial={artPicker} select={file => setFiles(current => [...current, file])} close={() => setArtPicker('')}/>}
      {link && <Modal title="Insert link" onClose={() => setLink(null)}>
        <form onSubmit={e => {
          e.preventDefault();
          const href = link.href.trim(), {start,end} = link;
          if (!validChatLink(href)) return;
          if (start === end) {
            insert(href,start,end);
          } else {
            setFormats(toggleFormat(formats,start,end,'link',href));
            selectRange(start,end);
          }
          setLink(null);
        }}>
          <div className="form-body"><Label name="Link address"><input type="url" required placeholder="https://"
            value={link.href} onChange={e => setLink({...link,href:e.target.value})}/></Label></div>
          <footer><Btn onClick={() => setLink(null)}>Cancel</Btn><button className="btn primary" disabled={!validChatLink(link.href.trim())}>Insert link</button></footer>
        </form></Modal>}
      {roster && (
        <Roster
          members={rosterMembers}
          onProfile={person => { showRoster(false); onProfile(person); }}
          presence={presence}
          close={() => showRoster(false)}
        />
      )}
      {poll && (
        <PollForm
          close={() => makePoll(false)}
          submit={(body, options) => {
            const choices = options.map(option => option.trim());
            if (!body.trim() || choices.some(option => !option)) throw Error('Enter a question and fill in each choice.');
            if (new Set(choices.map(option => option.toLowerCase())).size !== choices.length) throw Error('Poll choices must be different.');
            follow.current = true; onlyPins(false);
            outbox.send({body: body.trim(), options: choices});
            makePoll(false);
          }}
        />
      )}
      {editing && (
        <Modal title="Edit message" onClose={() => setEditing(null)}>
          <div className="form-body">
            <Label name="Message text">
              <textarea
                autoFocus
                rows={4}
                maxLength={8000}
                value={editing.body}
                onChange={(e) =>
                  setEditing({ ...editing, body: e.target.value, formats: shiftFormats(editing.formats, textChange(editing.body, e.target.value, e.target.selectionStart)) })
                }
              />
            </Label>
            <ErrorText error={job.error} />
          </div>
          <footer>
            <Btn onClick={() => setEditing(null)}>Cancel</Btn>
            <Btn
              kind="primary"
              disabled={job.busy}
              onClick={() =>
                job.run(async () => {
                  await api.command('channel.edit', {
                    channel: ch.id,
                    ...editing, ...trimChat(editing.body, editing.formats),
                  });
                  setEditing(null);
                })
              }
            >
              Save changes
            </Btn>
          </footer>
        </Modal>
      )}
      {deleting && (
        <Modal
          title="Delete this message for everyone?"
          onClose={() => confirmDelete(null)}
        >
          <footer>
            <Btn onClick={() => confirmDelete(null)}>Cancel</Btn>
            <Btn
              disabled={job.busy}
              onClick={() =>
                job.run(async () => {
                  await api.command('channel.delete', {
                    channel: ch.id,
                    id: deleting,
                  });
                  setOlder((xs) =>
                    xs.map((x) =>
                      x.id === deleting
                        ? { id: x.id, at: x.at, by: x.by, deleted: true }
                        : x,
                    ),
                  );
                  confirmDelete(null);
                })
              }
            >
              Delete message
            </Btn>
          </footer>
          <ErrorText error={job.error} />
        </Modal>
      )}
      <ErrorText error={job.error} />
    </div>
  );
}
export default function Channels({
    onUnread, onActivity,
  meeting,
  api,
  me,
  members,
  selected,
  inboxMessage,
  showing, rail, moveChats, separateChats,
  onSelect,
  onProfile,
  popOut,
  boards,openReference,initialPeer, compose, closeCompose, onDirectory, onVisit,
  tell,
}) {
  const [list, setList] = useState([]), [directoryReady,setDirectoryReady]=useState(false),
    [listError, listFailed] = useState(''),
    [generation, refresh] = useState(0),
    [edit, setEdit] = useState(null),
    [presence, setPresence] = useState({}),
    [direct, setDirect] = useState(null),
    [query, search] = useState(''),
    [recipientSearch, findRecipient] = useState(''),
    job = useJob();
  useEffect(() => {
    let live = true,
      sequence = 0;
    const reload = async (force = false) => {
      const request = ++sequence;
      try {
        const result = await api.command('channel.list', { force });
        if (live && sequence === request) {
          setList(result);
          setDirectoryReady(true); listFailed('');
        }
      } catch (e) {
        if (live && sequence === request) {setDirectoryReady(true); listFailed(e.message);}
      }
    };
    reload(generation > 0);
    let lastFocus = Date.now();
    const onFocus = () => {
      if (Date.now() - lastFocus < 15000) return;
      lastFocus = Date.now();
      reload();
    };
    window.addEventListener('focus', onFocus);
    return () => {
      live = false;
      window.removeEventListener('focus', onFocus);
    };
  }, [api, generation]);
  useViewRefresh("channels", () => refresh(n => n + 1));
  const raw =
    list.find((c) => c.id === selected) ||
    (direct?.id === selected ? direct : null) ||
    (!selected && !initialPeer ? list.find((c) => c.kind !== 'direct') : null);
  const peerId =
    raw?.kind === 'direct'
      ? Object.keys(raw.users).find((uid) => uid !== me?.id)
      : '';
  const ch = peerId
    ? { ...raw, name: members.find((m) => m.id === peerId)?.name || 'Teammate' }
    : raw;
  const viewedChannel = showing && !compose ? ch?.id : null;
  useLayoutEffect(() => trackViewedConversation(api.uid, viewedChannel), [api.uid, viewedChannel]);
  useEffect(()=>{if (directoryReady) onDirectory?.(list);},[list,directoryReady,onDirectory]);
  const visitRef=useRef(onVisit); visitRef.current=onVisit;
  useEffect(()=>{
    if (showing && !compose && ch && !ch.id.startsWith('pending_')) visitRef.current?.(peerId?'contact':'channel',peerId || ch.id);
  },[showing,!!compose,ch?.id,peerId]);
  const matches = (name) =>
    name.toLowerCase().includes(query.trim().toLowerCase());
  const people = members.filter(
    (m) => m.active && m.id !== me?.id && matches(m.name),
  );
  const visible = list.filter((c) => c.kind !== 'direct' && matches(c.name));
  useEffect(() => api.watchPresence(setPresence, tell), [api]);
  const drafts = useRef({}),
    openRequest = useRef(0), currentSelection = useRef(selected);
  currentSelection.current = showing ? selected : '';
  function openDirect(target) {
    const request = ++openRequest.current;
    const existing =
      list.find((c) => c.kind === 'direct' && c.users?.[target]) ||
      (direct?.users?.[target] ? direct : null);
    if (existing) {
      onSelect(existing.id);
      return;
    }
    currentSelection.current = 'pending_' + target;
    onSelect(currentSelection.current);
    job.run(async () => {
      let c;
      try { c = await api.command('channel.direct', { target }); }
      catch (e) { if (request === openRequest.current && currentSelection.current === 'pending_' + target) { onSelect(''); tell(e); } return; }
      setDirect(c);
      setList((old) => (old.some((x) => x.id === c.id) ? old : [...old, c]));
      if (request === openRequest.current && currentSelection.current === 'pending_' + target) onSelect(c.id);
    });
  }
  useEffect(() => {
    if (initialPeer) openDirect(initialPeer);
  }, [api, initialPeer]);
  useEffect(() => {
    if (compose?.peer) { openDirect(compose.peer); closeCompose(); }
    else if (compose) findRecipient('');
  }, [compose]);
  const [expanded, expand] = useState(true),
    [hiddenOpen, showHidden] = useState(false);
  const [positions, setActivity] = useState([]);
  const activity = React.useMemo(() => positions.filter(row => row.unread),[positions]);
  useEffect(() => api.watchUnreadConversations((rows,confirmed) => { setActivity(rows); onActivity?.({uid:api.uid,rows:rows.filter(row => row.unread),confirmed}); },
    e => { setActivity([]); onActivity?.(null); tell(e); }), [api,onActivity]);
  useEffect(() => {
    onUnread?.(activity.reduce((total, item) => total + (item.count || 1), 0));
  }, [activity, onUnread]);
  const unknownChannels = [...new Set([...activity.map(a => a.channel), showing && selected])]
    .filter(id => id && !id.startsWith('pending_') && !list.some(c => c.id === id)).sort().join(',');
  useEffect(() => {
    if (unknownChannels) refresh(n => n + 1);
  }, [unknownChannels]);
  const unreadPeers = new Set(activity.map(a => a.peer).filter(Boolean));
  const unreadChannels = new Set(activity.filter(a => !a.peer).map(a => a.channel));
  const storageKey = 'monexus.conversations.' + me.id;
  const [order, setOrder] = useState(() => {
    try {
      return JSON.parse(localStorage.getItem(storageKey)) || {};
    } catch {
      return {};
    }
  });
  const [orderReady, ready] = useState(false),
    writes = useRef(Promise.resolve());
  useEffect(() => {
    let live = true;
    api
      .command('conversations.order')
      .then((remote) => {
        if (live) {
          setOrder(old => ({...remote,arrangedAt:old.arrangedAt}));
        }
      })
      .catch(tell)
      .finally(() => {
        if (live) ready(true);
      });
    return () => {
      live = false;
    };
  }, [api, storageKey]);
  useEffect(() => {
    if (orderReady) localStorage.setItem(storageKey, JSON.stringify(order));
  }, [order, orderReady, storageKey]);
  const sorted = (items, group) => {
    const positionsById = new Map();
    for (const a of positions) {
      const channel = list.find(c => c.id === a.channel);
      const peer = a.peer || (channel?.kind === 'direct' && Object.keys(channel.users || {}).find(uid => uid !== me.id));
      const target = group === 'Channels' ? a.channel : peer;
      if (target) positionsById.set(target,Number(a.latest.split('_')[0]) || 0);
    }
    const arranged = order.arrangedAt?.[group] || 0;
    const recent = id => Math.max(arranged,positionsById.get(id) || 0);
    const ids = order[group] || [];
    const rank = (id) =>
      ids.includes(id) ? ids.indexOf(id) : Number.MAX_SAFE_INTEGER;
    return [...items].sort((a, b) => recent(b.id) - recent(a.id) || rank(a.id) - rank(b.id));
  };
  function shift(items, group, index, offset) {
    const ids = items.map((x) => x.id),
      target = index + offset;
    if (target < 0 || target >= ids.length) return;
    ids.splice(target, 0, ids.splice(index, 1)[0]);
    const next = { ...order, [group]: ids, arrangedAt:{...order.arrangedAt,[group]:Date.now()} };
    localStorage.setItem(storageKey, JSON.stringify(next));
    setOrder(next);
    writes.current = writes.current
      .then(() => api.command('conversations.arrange', { group, ids }))
      .catch(tell);
  }
  useEffect(() => {
    if (showing) expand(true);
  }, [showing]);
  const visibility = useJob();
  const badges = [
    ...members.filter(p => p.active && unreadPeers.has(p.id)).map(p => ['Direct messages',p.id]),
    ...list.filter(c => c.kind !== 'direct' && unreadChannels.has(c.id)).map(c => ['Channels',c.id]),
  ];
  const hiddenUnread = badges.filter(([group,id]) => order.hidden?.[group]?.includes(id)).length;
  function setHidden(item, group, hidden) {
    visibility.run(async () => {
      const saved = await api.command('conversations.visibility', { group, id: item.id, hidden });
      setOrder(current => ({ ...current, hidden: saved }));
    });
  }
  const recipients = members.filter(m => m.active && m.id !== me.id &&
    (m.name + ' ' + m.email).toLowerCase().includes(recipientSearch.trim().toLowerCase()));
  const groupList = (items, group, dm, hidden = false) => {
    const rows = sorted(items, group).filter(x => !!order.hidden?.[group]?.includes(x.id) === hidden);
    if (hidden && !rows.length) return null;
    return (
      <>
        <h4>{group}</h4>
        {rows.map((item, i) => (
          <div
            className="conversation-row"
            onContextMenu={(e) =>
              quickMenu(e, [
                {
                  label: 'Open ' + item.name,
                  run: () => (dm ? openDirect(item.id) : onSelect(item.id)),
                },
                popOut && { label: 'Open in new window', run: () =>
                  popOut('channels', dm ? { peer: item.id } : { channel: item.id }, item.name) },
                dm && { label: 'View profile', run: () => onProfile(item) },
                orderReady && { label: hidden ? 'Unhide' : 'Hide', run: () => setHidden(item, group, !hidden) },
                orderReady &&
                  !hidden &&
                  !query &&
                  i > 0 && {
                    label: 'Move up',
                    run: () => shift(rows, group, i, -1),
                  },
                orderReady &&
                  !hidden &&
                  !query &&
                  i < rows.length - 1 && {
                    label: 'Move down',
                    run: () => shift(rows, group, i, 1),
                  },
              ])
            }
            key={item.id}
            draggable={!hidden && orderReady && !query}
            onDragStart={(e) =>
              e.dataTransfer.setData(
                'monexus/chat',
                JSON.stringify([group, item.id]),
              )
            }
            onDragOver={(e) => {
              if (e.dataTransfer.types.includes('monexus/chat'))
                e.preventDefault();
            }}
            onDrop={(e) => {
              e.preventDefault();
              const data = e.dataTransfer.getData('monexus/chat');
              if (!data) return;
              const [g, id] = JSON.parse(data);
              const from = rows.findIndex((x) => x.id === id);
              if (!hidden && g === group && from >= 0) shift(rows, group, from, i - from);
            }}
          >
            {dm && <button className="dm-photo" aria-label={'View profile of ' + item.name}
              onClick={() => onProfile(item)}>
              <PersonIcon person={item} state={presence[item.id]} />
            </button>}
            <button
              className={
                'nav-item sub ' +
                (showing && (dm ? peerId === item.id : ch?.id === item.id)
                  ? 'selected'
                  : '')
              }
              disabled={dm && job.busy}
              onClick={() => {
                if (dm) openDirect(item.id);
                else {
                  openRequest.current++;
                  onSelect(item.id);
                }
              }}
            >
              {!dm && (item.kind === 'announcement' ? (
                <Megaphone />
              ) : (
                <Hash />
              ))}
              <span>{item.name}</span>
              {(dm ? unreadPeers : unreadChannels).has(item.id) &&
                <span className="unread-dot" aria-label="Unread messages" title="Unread messages" />}
            </button>
            <IconButton icon={hidden ? Eye : EyeOff} label={(hidden ? 'Unhide ' : 'Hide ') + item.name}
              disabled={!orderReady || visibility.busy} onClick={() => setHidden(item, group, !hidden)} />
          </div>
        ))}
      </>
    );
  };
  return (
    <>
      {rail &&
        createPortal(
          <>
            <div className="conversation-heading">
              <button
                className={'nav-item ' + (showing ? 'selected' : '')}
                aria-expanded={expanded}
                onClick={() => {
                  expand(!expanded);
                  if (!expanded) refresh((n) => n + 1);
                }}
              >
                <MessagesSquare />
                Chats &amp; channels{expanded ? <ChevronDown /> : <ChevronRight />}
                {badges.length > 0 && <small className="unread-count" aria-label={badges.length + ' unread conversations'}>{badges.length}</small>}
              </button>
              {moveChats && <IconButton icon={separateChats ? PanelLeftClose : PanelRightOpen}
                label={separateChats ? 'Move chats to navigation' : 'Show chats in a separate panel'} onClick={moveChats}/>}
              {isAdmin(me) && (
                <IconButton
                  icon={Plus}
                  label="New channel"
                  onClick={() => setEdit({})}
                />
              )}
            </div>
            {expanded && (
              <div className="conversation-list">
                <input
                  type="search"
                  aria-label="Find conversations"
                  placeholder="Find a conversation"
                  value={query}
                  onChange={(e) => search(e.target.value)}
                />
                {groupList(visible, 'Channels', false)}
                {groupList(people, 'Direct messages', true)}
                <button
                  className="rail-order"
                  aria-expanded={hiddenOpen}
                  onClick={() => showHidden(!hiddenOpen)}
                >
                  {hiddenOpen ? <ChevronDown size={13}/> : <ChevronRight size={13}/>} Hidden
                  {hiddenUnread > 0 && <small className="unread-count" aria-label={hiddenUnread + ' unread hidden conversations'}>{hiddenUnread}</small>}
                </button>
                {hiddenOpen && <div className="hidden-conversations">
                  {groupList(visible, 'Channels', false, true)}
                  {groupList(people, 'Direct messages', true, true)}
                  {![...visible.filter(x => order.hidden?.Channels?.includes(x.id)),
                    ...people.filter(x => order.hidden?.['Direct messages']?.includes(x.id))].length &&
                    <small>No hidden conversations</small>}
                </div>}
                <ErrorText error={listError || job.error || visibility.error} />
              </div>
            )}
          </>,
          rail,
        )}
      {showing && (
        <div className="chat-page">
          <div className="channel-layout conversation-only">
            {ch ? (
              <Feed
                key={ch.id}
                inboxMessage={inboxMessage?.channel === ch.id ? inboxMessage : null}
                boards={boards} openReference={openReference} channels={list} refreshChannels={() => refresh(n => n + 1)} {...{ api, ch, me, members, tell, presence, meeting, onProfile, popOut }}
                initialDraft={drafts.current[peerId || ch.id] || ''}
                saveDraft={value => { drafts.current[peerId || ch.id] = value; }}
                configure={isAdmin(me) && !peerId ? () => setEdit(ch) : null}
              />
            ) : selected?.startsWith('pending_') ? (
              <div className="feed">
                <h2>{members.find((m) => m.id === selected.slice(8))?.name}</h2>
                <div className="feed-posts" aria-busy="true" />
                <div className="composer">
                  <textarea
                    autoFocus
                    aria-label="Message"
                    placeholder="Write a message…"
                    onChange={(e) => {
                      drafts.current[selected.slice(8)] = { body: e.target.value, tags: [] };
                    }}
                  />
                </div>
              </div>
            ) : (
              <Empty>{listError || job.error || (selected || initialPeer ? 'Opening conversation…' : 'Choose a channel or teammate in the sidebar.')}</Empty>
            )}
          </div>
        </div>
      )}
      {compose && !compose.peer && <Modal title="New message" onClose={closeCompose}>
        <div className="form-body recipient-picker">
          <input type="search" autoFocus aria-label="Find a teammate" placeholder="Search by name or email"
            value={recipientSearch} onChange={e => findRecipient(e.target.value)}/>
          {recipients.map(m =>
            <button className="activity-row" key={m.id} disabled={job.busy} onClick={() => { closeCompose(); openDirect(m.id); }}>
              <PersonIcon person={m} state={presence[m.id]}/><span className="grow"><strong>{m.name}</strong><small>{m.email}</small></span>
              <ChevronRight size={16}/></button>)}
          {!recipients.length && <Empty>No matching teammates.</Empty>}
        </div>
      </Modal>}
      {edit && (
        <ChannelSettings
          {...{ api, members }}
          initial={edit.id ? edit : null}
          onClose={() => setEdit(null)}
          saved={(id) => {
            setEdit(null);
            refresh((n) => n + 1);
            onSelect(id);
          }}
        />
      )}
    </>
  );
}
