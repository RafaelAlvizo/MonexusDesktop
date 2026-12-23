import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  CalendarDays,
  CalendarPlus,
  ChevronLeft,
  ChevronRight,
  Phone,
  Clock3, Video, VideoOff, Mic, MicOff, Repeat2,
} from 'lucide-react';
import {
  Btn,
  IconButton,
  Label,
  Modal,
  Check,
  ErrorText,
  useJob,
  useLoad,
  Tabs, Avatar, useViewRefresh,
} from '../ui.jsx';
import { newId, deliveryFor, meetingEnded } from '../../functions/core/model.mjs';
import { watchMeetingState } from '../meetingSession.mjs';
import { desktop, nativeAction, reserveCallWindow } from '../native.mjs';
import { usePresentationPrivacy } from '../sharePrivacy.mjs';
import Call from './Call.jsx';
import Recordings from './Recordings.jsx';
import { BrainstormArchive } from './Brainstorm.jsx';
import { TranscriptArchive } from './Transcriptions.jsx';
import { getMeetingRingtone, ringtoneVolume, meetingSoundEnabled, ringMeeting } from '../meetingAudio.mjs';
import { meetingPreference, rememberMeetingPreference } from '../meetingPreferences.mjs';

import { localClock } from '../../functions/core/recurrence.mjs';
const weekdayNames = ['Sunday','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday'];
import {dayKey,firstMeeting,scheduleRows} from '../schedule.mjs';
const minute = 60000;
const clock = (at) =>
  new Date(at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
function Plan({ api, me, members, context, close, created }) {
  const channelList = useLoad(() => api.command('channel.list'), [api]);
  const meeting = context.meeting, channel = context.ch || channelList.data?.find(ch=>ch.id===meeting?.channel),
    instant = context.mode === 'now';
  const inChannel = channel && channel.kind !== 'direct';
  const channelPeople = channel ? members.filter(p=>p.active && p.id!==me.id && (channel.everyone || channel.users?.[p.id])).map(p=>p.id) : [];
  const durationKey = instant ? 'instantDuration' : 'scheduledDuration';
  const originalDuration = meeting?.end == null ? '' : String((meeting.end - meeting.start) / minute);
  const first = new Date(meeting?.start ?? Date.now() + 30 * minute);
  first.setSeconds(0, 0);
  if (context.day && context.day > dayKey(first)) {
    const [y, m, d] = context.day.split('-').map(Number);
    first.setFullYear(y, m - 1, d);
    first.setHours(9, 0, 0, 0);
  }
  const zone = meeting?.recurrence?.timeZone || Intl.DateTimeFormat().resolvedOptions().timeZone;
  const localDateTime = at => new Date(localClock(zone)(at)).toISOString().slice(0,16);
  const [days,setDays] = useState(meeting?.recurrence?.days || []);
  const [title, setTitle] = useState(
      meeting?.title ?? (channel
        ? channel.kind === 'direct'
          ? 'Call with ' + [me.name, channel.name].join(' & ')
          : channel.name + ' meeting'
        : instant ? me.name + '’s meeting' : ''),
    ),
    [start, setStart] = useState(localDateTime(first.getTime())),
    [duration, length] = useState(() => meeting ? originalDuration : meetingPreference(me.id, durationKey, instant ? '' : '60')),
    [auto, admission] = useState(() => meeting ? meeting.auto : meetingPreference(me.id, 'autoAdmit', true)),
    [invited, invite] = useState(() => meeting?.invited.filter(uid => uid !== me.id) || channelPeople),
    [query, search] = useState(''),
    [guestType, typeGuests] = useState('People'),
    [roleIds, setRoles] = useState([]),
    [channels, setChannels] = useState([]);
  const groups = useLoad(() => api.command('roles.list'), [api]);
  const guests =
    guestType === 'People'
      ? members.filter((m) => m.active && m.id !== me.id)
      : guestType === 'Roles'
        ? groups.data || []
        : (channelList.data || []).filter(
            (c) => c.kind !== 'direct' && c.id !== channel?.id,
          );
  const matchingGuests = guests.filter(g=>g.name.toLowerCase().includes(query.trim().toLowerCase()))
    .sort((a,b) => (guestType==='People' && Number(channelPeople.includes(b.id))-Number(channelPeople.includes(a.id))) || a.name.localeCompare(b.name));
  const selected =
    guestType === 'People'
      ? invited
      : guestType === 'Roles'
        ? roleIds
        : channels;
  const setGuests =
    guestType === 'People'
      ? invite
      : guestType === 'Roles'
        ? setRoles
        : setChannels;

  const allSelected = channelPeople.every(uid=>invited.includes(uid));
  const chosenStart = meeting && start===localDateTime(meeting.start) && (!days.length || days.includes(new Date(start+'Z').getUTCDay()))
    ? meeting.start : firstMeeting(start,days,zone,Date.now());
  const preset = !days.length?'Once':days.length===7?'Every day':days.length===5 && !days.includes(6) && !days.includes(0)?'Weekdays':'Custom';
  const key = useRef(newId('meet')),
    job = useJob();
  return (
    <Modal
      title={meeting ? 'Edit meeting' : instant ? 'Start call' : 'Schedule a meeting'}
      subtitle={channel?.name || 'Calendar'}
      onClose={() => !job.busy && close()}
    >
      <form
        className="scheduler-form"
        onSubmit={(e) => {
          e.preventDefault();
          job.run(async () => {
            const popup = instant && reserveCallWindow(key.current, title);
            try {
              const fields = { title, duration: duration === '' ? null : Number(duration),
                invited, roleIds, channels, auto,
                ...(!instant && {recurrence:days.length ? {days,timeZone:zone} : null, following:!!meeting?.seriesId}),
                start:chosenStart };
              const room = meeting
                ? await api.command('meeting.update', { ...fields, id: meeting.id, rev: meeting.rev || 0, upcomingOnly: true })
                : await api.command('meeting.create', { ...fields, id: key.current, channel: channel?.id || '', inviteChannel:false, instant });
              if (!meeting || duration !== originalDuration) rememberMeetingPreference(me.id, durationKey, duration);
              if (!meeting || auto !== meeting.auto) rememberMeetingPreference(me.id, 'autoAdmit', auto);
              if (popup) popup.open();
              await created(room);
            } catch (e) {
              if (popup) popup.cancel();
              throw e;
            }
          });
        }}
      >
        <div className="form-body scroll">
          <div className={instant ? "call-basics" : ""}>
          <Label name="Meeting name">
            <input
              autoFocus
              required
              maxLength={120}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Design review"
            />
          </Label>
          <div className={instant ? "instant-duration" : "form-grid"}>
            {!instant && (
              <>
                <Label name="Date">
                  <input
                    required
                    type="date"
                    min={localDateTime(Date.now()).slice(0,10)}
                    value={start.split('T')[0]}
                    onChange={(e) =>
                      setStart(e.target.value + 'T' + start.split('T')[1])
                    }
                  />
                </Label>
                <Label name="Start time">
                  <input
                    required
                    type="time"
                    value={start.split('T')[1]}
                    onChange={(e) =>
                      setStart(start.split('T')[0] + 'T' + e.target.value)
                    }
                  />
                </Label>
              </>
            )}
            <Label name="Duration">
              <select value={duration} onChange={(e) => length(e.target.value)}>
                <option value="">No time limit</option>
                {[...new Set([15, 30, 45, 60, 90, 120, 240, 480, ...(duration ? [Number(duration)] : [])])].sort((a,b)=>a-b).map((n) => (
                  <option key={n} value={n}>
                    {n} minutes
                  </option>
                ))}
              </select>
            </Label>
          </div>
          </div>
          {!instant && <fieldset className="repeat-days"><legend><Repeat2 size={16}/> Repeat</legend>
            <div className="repeat-presets">
              {Object.entries({'Once':[],'Weekdays':[1,2,3,4,5],'Every day':[1,2,3,4,5,6,0]}).map(([label,values])=>
                <button key={label} type="button" aria-pressed={preset===label} onClick={()=>setDays(values)}>{label}</button>)}
            </div>
            <div className="weekday-strip">{[1,2,3,4,5,6,0].map(n => <button type="button" key={n} aria-label={weekdayNames[n]}
              aria-pressed={days.includes(n)} onClick={() => setDays(ds => ds.includes(n) ? ds.filter(v => v !== n) : [...ds,n])}>{weekdayNames[n].slice(0,3)}</button>)}</div>
            <small>{days.length && chosenStart ? 'First meeting · '+new Date(chosenStart).toLocaleString(undefined,{timeZone:zone,weekday:'short',month:'short',day:'numeric',hour:'numeric',minute:'2-digit'}) : 'One-time meeting'} · {zone}</small>
            {meeting?.seriesId && <small>Changes apply to this and later meetings.</small>}
          </fieldset>}
          <section className="guest-section">
            <div className="section-line"><h3>Guests</h3>
              <small>{invited.length} {invited.length===1?'person':'people'} · {roleIds.length} {roleIds.length===1?'role':'roles'} · {channels.length} {channels.length===1?'channel':'channels'}</small>
            </div>
            {inChannel ? <div className="channel-access">
              <Check checked={allSelected} onChange={e=>invite(e.target.checked ? [...new Set([...invited,...channelPeople])] : invited.filter(uid=>!channelPeople.includes(uid)))}>
                Invite everyone in {channel.name}
              </Check>
              <small>Any channel member can join from the channel. Only selected guests get invitations.</small>
            </div> : channel && <small>{channel.name} · Both people invited</small>}
            <Tabs
              values={['People', 'Roles', 'Channels']}
              value={guestType}
              onChange={(v) => {
                typeGuests(v);
                search('');
              }}
            />
            <input
              type="search"
              aria-label="Find guests"
              placeholder={'Find ' + guestType.toLowerCase() + '…'}
              value={query}
              onChange={(e) => search(e.target.value)}
            />
            <div className="meeting-people">
              {!matchingGuests.length && <small>No matching {guestType.toLowerCase()}.</small>}
              {matchingGuests.map((g) => (
                  <Check
                    key={g.id}
                    checked={selected.includes(g.id)}
                    disabled={guestType==='People' && channel?.kind==='direct' && channelPeople.includes(g.id)}
                    onChange={(e) =>
                      setGuests(
                        e.target.checked
                          ? [...selected, g.id]
                          : selected.filter((i) => i !== g.id),
                      )
                    }
                  >
                    {guestType==='People' && <Avatar person={g}/>}
                    <span>{g.name}</span>
                    {inChannel && guestType==='People' && channelPeople.includes(g.id) && <small>Channel</small>}
                  </Check>
                ))}
            </div>
            <ErrorText error={groups.error || channelList.error} />
          </section>
          <div className="admission-option"><Check checked={auto} onChange={(e) => admission(e.target.checked)}>
            {inChannel ? 'Automatically admit guests and channel members' : 'Automatically admit invited people'}
          </Check>
          {!auto && (
            <small>
              You’ll see requests in the call and can admit each person.
            </small>
          )}
          </div>
          <ErrorText error={job.error} />
        </div>
        <footer>
          <Btn disabled={job.busy} onClick={close}>Cancel</Btn>
          <button
            className="btn primary"
            disabled={job.busy || !title.trim() || (!instant && !chosenStart)}
          >
            {meeting ? 'Save changes' : instant ? 'Start call' : 'Schedule meeting'}
          </button>
        </footer>
      </form>
    </Modal>
  );
}
function Month({ day, select, rooms }) {
  const selected = new Date(day + 'T12:00:00'),
    y = selected.getFullYear(),
    m = selected.getMonth(),
    first = new Date(y, m, 1);
  const days = new Date(y, m + 1, 0).getDate(),
    dates = new Set(
      rooms.filter((r) => !r.ended).map((r) => dayKey(new Date(r.start))),
    );
  return (
    <aside className="month-panel">
      <div className="section-line">
        <IconButton
          icon={ChevronLeft}
          label="Previous month"
          onClick={() => select(dayKey(new Date(y, m - 1, 1)))}
        />
        <b>
          {selected.toLocaleDateString(undefined, {
            month: 'long',
            year: 'numeric',
          })}
        </b>
        <IconButton
          icon={ChevronRight}
          label="Next month"
          onClick={() => select(dayKey(new Date(y, m + 1, 1)))}
        />
      </div>
      <div className="month-grid">
        {Array.from({ length: 7 }, (_, i) => (
          <small key={'w' + i}>
            {new Date(2024, 0, 7 + i).toLocaleDateString(undefined, {
              weekday: 'narrow',
            })}
          </small>
        ))}
        {Array.from({ length: first.getDay() }, (_, i) => (
          <span key={'space' + i} />
        ))}
        {Array.from({ length: days }, (_, i) => {
          const key = dayKey(new Date(y, m, i + 1));
          return (
            <button
              key={key}
              aria-label={key}
              aria-pressed={day === key}
              className={dates.has(key) ? 'has-meeting' : ''}
              onClick={() => select(key)}
            >
              {i + 1}
            </button>
          );
        })}
      </div>
      <Btn onClick={() => select(dayKey(new Date()))}>Today</Btn>
    </aside>
  );
}
function Prejoin({person,busy,join}) {
  const uid = person.id;
  const [camera,setCamera] = useState(false), [mic,setMic] = useState(false), [error,fail] = useState('');
  const [ready,setReady] = useState(false), preview = useRef(null);
  useEffect(() => {
    if (!camera) return;
    let live = true, stream;
    const id = meetingPreference(uid,'camera','');
    navigator.mediaDevices.getUserMedia({video:id ? {deviceId:{ideal:id}} : true,audio:false}).then(result=>{
      if (!live) { result.getTracks().forEach(t=>t.stop()); return; }
      stream=result; preview.current.srcObject=result; setReady(true);
    }).catch(e=>{ if(live) { fail(e.message); setCamera(false); } });
    return ()=>{live=false; stream?.getTracks().forEach(t=>t.stop());};
  },[uid,camera]);
  return <div className="prejoin panel stack">
    <div className="preview-screen">{camera ? <video ref={preview} muted autoPlay playsInline/> : <div className="preview-person"><Avatar person={person}/><strong>{person.name}</strong></div>}
      <div className="preview-controls"><Btn icon={camera ? Video : VideoOff} aria-pressed={camera} disabled={busy} onClick={()=>{setReady(false);fail('');setCamera(!camera);}}>{camera?'Camera on':'Camera off'}</Btn>
      <Btn icon={mic ? Mic : MicOff} aria-pressed={mic} disabled={busy} onClick={()=>setMic(!mic)}>{mic?'Mic on':'Mic off'}</Btn></div>
    </div>
    <small>{mic?'Your microphone will be on when you join.':'You will join muted.'}</small><ErrorText error={error}/>
    <Btn kind="primary" disabled={busy || (camera && !ready)} onClick={()=>join({camera,mic})}>{busy?'Joining…':'Join meeting'}</Btn></div>;
}
export default function Meetings({
  api,
  me,
  members,
  tell,
  prefs, policy,
  visible,
  hub,
  request,
  reminders = true, receiver = false,
  callRoom = '',
  onAttendance, onPlan, agendaSlot, openCalendar,
}) {
  const [rooms, setRooms] = useState([]),
    [now, setNow] = useState(Date.now()),
    [day, select] = useState(dayKey(new Date())),
    [plan, setPlan] = useState(null),
    [deleting, setDeleting] = useState(null),
    [call, setCall] = useState(null),
    [invite, setInvite] = useState(null),
    [listing, setListing] = useState('Upcoming'),
    [joinMessage, setJoinMessage] = useState(''),
    [error, fail] = useState('');
  const offset = useRef(0),
    job = useJob(),
    joining = useRef(false);
  const [recordSlot,setRecordSlot]=useState(null);
  const sharingPrivate = usePresentationPrivacy();
  const [roomListReady, setRoomListReady] = useState(false);
  const [refreshVersion, bump] = useState(0);
  useViewRefresh("meetings", () => bump(n => n + 1));
  const reportPlan=useRef(onPlan);
  reportPlan.current=onPlan;
  useEffect(()=>{if(plan && !plan.meeting) reportPlan.current?.(plan.mode);},[plan]);
  useEffect(() => {
    if (request) setPlan(request);
  }, [request]);
  useEffect(
    () =>
      api.watchMeetings(
        (data) => {
          setNow(Date.now() + offset.current);
          setRooms(data.sort((a, b) => a.start - b.start));
          setRoomListReady(true);
          fail('');
        },
        (e) => fail(e.message),
      ),
    [api, refreshVersion],
  );
  useEffect(() => {
    const tick = () => setNow(Date.now() + offset.current);
    const off = api.watchClock((x) => {
      offset.current = x;
      tick();
    });
    const wake = (e) => {
      if (e.data?.kind === 'meeting_clock') tick();
    };
    desktop?.addEventListener('message', wake);
    const timer = setInterval(tick, 15000);
    window.addEventListener('focus', tick);
    return () => {
      off();
      desktop?.removeEventListener('message', wake);
      clearInterval(timer);
      window.removeEventListener('focus', tick);
    };
  }, [api]);
  const invitationTime = room => Math.max(room.start, room.invitations?.[me.id]?.at || 0);
  const windowMs = 120000;
  const nextBoundary = rooms.reduce((next, m) => {
    if (m.ended) return next;
    return Math.min(next, ...[m.start - 5 * minute, m.start, invitationTime(m) + windowMs, m.end].filter(at => at > now));
  }, Infinity);
  useEffect(() => {
    if (!Number.isFinite(nextBoundary)) return;
    const delay = Math.min(2147483647, Math.max(1, nextBoundary - Date.now() - offset.current + 10));
    const wake = setTimeout(() => setNow(Date.now() + offset.current), delay);
    if (desktop && reminders) nativeAction('meeting_alarm', { delay });
    return () => { clearTimeout(wake); if (desktop && reminders) nativeAction('meeting_alarm', { delay:0 }); };
  }, [nextBoundary, reminders]);
  const seen = (id, phase) => 'monexus.meeting.' + me.id + '.' + id + '.' + phase;
  const inviteKey = m => seen(m.id, 'open' + (m.invitations?.[me.id]?.at || (m.instant ? '' : m.start)));
  const modeFor = (m, opening = true) => deliveryFor(opening ? 'meeting_call' : 'meeting_reminder', policy, prefs, prefs.presence);
  useEffect(() => {
    if (sharingPrivate || !policy || !reminders || ['Do Not Disturb', 'Offline'].includes(prefs.presence)) return;
    for (const m of rooms) {
      if (meetingEnded(m, now) || (m.instant && m.host === me.id) || m.removed?.includes(me.id)) continue;
      const remaining = m.start - now, mode = modeFor(m,remaining <= 0);
      if ((!mode.sound && !mode.banner) || remaining > 5 * minute) continue;
      const opening = remaining <= 0, key = opening ? inviteKey(m) : seen(m.id, 'soon' + m.start);
      if (localStorage.getItem(key) || (opening && (now >= invitationTime(m) + windowMs || call || invite))) continue;
      if (opening) { setInvite(m.id); break; }
      localStorage.setItem(key, '1');
      const title = 'Meeting in ' + Math.ceil(remaining / minute) + ' min';
      if (desktop) nativeAction('deliver_notification', { title, body:m.title, banner:mode.banner, sound:false, reminder:true });
      else if (!receiver && mode.banner) tell(title + ' · ' + m.title);
    }
  }, [rooms, now, call, invite, me.id, prefs, policy, reminders, sharingPrivate]);
  function dismissMeeting(m) {
    localStorage.setItem(inviteKey(m), '1');
    setInvite(null);
  }
  async function declineMeeting(m) {
    if (m.host === me.id) { dismissMeeting(m); return; }
    await api.command('meeting.decline', { id: m.id, invitationAt: invitationTime(m) });
    dismissMeeting(m);
  }
  function openMeeting(m) {
    if (receiver) nativeAction('join_invited', { room:m.id, account:me.id });
    else reserveCallWindow(m.id, m.title).open();
    localStorage.setItem(inviteKey(m), '1');
    setInvite(null);
  }
  async function join(m, devices) {
    if (joining.current || call) return;
    joining.current = true;
    const sessionKey = 'monexus.call.' + me.id + '.' + m.id;
    const previousSession = sessionStorage.getItem(sessionKey);
    const session = crypto.randomUUID();
    try {
      const result = await api.command('meeting.join', { id: m.id, session, previousSession, speechClient:true, speechRelay:true, trickle:true });
      sessionStorage.setItem(sessionKey, session);
      localStorage.setItem(inviteKey(m), '1');
      setInvite(null);
      setJoinMessage('');
      setCall({ id: m.id, room: m, session, devices, ...result });
    } finally {
      joining.current = false;
    }
  }
  const listed = callRoom && rooms.find(m => m.id === callRoom);
  const needsPreview = !!callRoom && roomListReady && !listed;
  const preview = useLoad(()=>needsPreview ? api.command('meeting.preview',{id:callRoom}) : null,[api,callRoom,needsPreview]);
  const target = listed || preview.data;
  const [joined,setJoined]=useState(null);
  useEffect(()=>{
    if (!call) return;
    setJoined(null);
    return watchMeetingState((next, error) => api.watchJoinedMeeting(call.id, next, error), setJoined);
  },[api,call]);
  function closeCall() {
    if (desktop) nativeAction('close_window');
    else window.close();
  }
  const room = call && ((joined?.id===call.id && joined) || rooms.find((x) => x.id === call.id) || {...call.room,invited:call.room.invited || []});
  const incoming = !sharingPrivate && rooms.find(x => x.id === invite && !meetingEnded(x, now) && !x.removed?.includes(me.id) && invitationTime(x) + windowMs > now);
  const incomingMode = incoming ? modeFor(incoming) : {};
  const caller = incoming && members.find(p => p.id === (incoming.invitations?.[me.id]?.by || incoming.host));
  const ringtone = getMeetingRingtone(me.id), level = ringtoneVolume(me.id);
  const audible = !!policy && incomingMode.sound && meetingSoundEnabled(me.id, 'ringtone');
  useEffect(() => {
    if (!incoming || !audible || call || !window.AudioContext) return;
    const duration = Math.min(90000, invitationTime(incoming) + windowMs - Date.now() - offset.current);
    if (duration > 0) return ringMeeting(duration, ringtone, level);
  }, [incoming?.id, audible, call, ringtone, level]);
  useEffect(() => {
    if (!desktop || !incoming || !incomingMode.banner || !policy || call) return;
    const receive = event => {
      if (event.data?.kind !== 'meeting_invite_action' || event.data.room !== incoming.id) return;
      if (event.data.join) job.run(() => openMeeting(incoming));
      else if (event.data.dismissed || incoming.host === me.id) dismissMeeting(incoming);
      else job.run(() => declineMeeting(incoming)).then(() => {
        if (!localStorage.getItem(inviteKey(incoming))) setInvite(null);
      });
    };
    desktop.addEventListener('message', receive);
    nativeAction('meeting_invite', { room:incoming.id, title:incoming.title, caller:caller?.name || 'A teammate', scheduled:!incoming.instant });
    return () => {
      desktop.removeEventListener('message', receive); nativeAction('dismiss_invite', { room:incoming.id });
    };
  }, [incoming?.id, incoming && invitationTime(incoming), caller?.name, incomingMode.banner, !!policy, call]);
  const archive = hub && listing === 'Transcriptions';
  const history = hub && listing === 'History';
  const rows = scheduleRows(rooms,now,day);
  const upcoming = rooms.filter(x => !meetingEnded(x, now));
  const agenda = history ? rows.history : hub ? rows.upcoming : rows.calendar;
  const current = hub ? rows.live : rows.live.filter(m=>dayKey(new Date(m.start))===day);
  useEffect(() => {
    if (invite && !incoming) setInvite(null);
  }, [invite, incoming]);
  const joinButton = (m) => (
    <Btn
      icon={Phone}
      kind="primary"
      disabled={job.busy || !!call}
      onClick={() => job.run(() => openMeeting(m))}
    >
      Join meeting
    </Btn>
  );
  return (
    <>
      {agendaSlot && createPortal(<>
        <header className="agenda-clock"><time>{clock(now)}</time><span>{new Date(now).toLocaleDateString(undefined,{weekday:'long',month:'long',day:'numeric'})}</span></header>
        <div className="section-line"><h2>Today’s meetings</h2><IconButton icon={CalendarPlus} label="Schedule a meeting" onClick={() => setPlan({mode:'schedule'})}/></div>
        {error && <ErrorText error={error}/>}
        {rows.scheduled.map(m => <button className="agenda-card" key={m.id}
          onClick={() => {
            if (m.start<=now) job.run(()=>openMeeting(m));
            else if (m.host === me.id) setPlan({meeting:m});
            else { select(dayKey(new Date(m.start))); openCalendar?.(); }
          }}>
          <time>{m.start<=now?'Join now · ':''}{clock(m.start)}</time>
          <strong>{m.title}</strong><small>{m.recurrence && <Repeat2 size={13}/>} {members.find(p=>p.id===m.host)?.name}</small>
        </button>)}
        {roomListReady && !rows.scheduled.length && <p className="muted">No more meetings today.</p>}
      </>,agendaSlot)}
      {callRoom && !call && <section className="page">
        <h1>{target?.title || 'Meeting'}</h1>
        {target && !meetingEnded(target,now) ? <Prejoin key={target.id} person={me} busy={job.busy}
          join={devices => job.run(()=>join(target,devices))}/> : <p role="status">{error || preview.error || (roomListReady && !preview.loading ? 'This meeting is unavailable.' : 'Opening meeting…')}</p>}
        {joinMessage && <p role="status">{joinMessage}</p>}
        <ErrorText error={job.error}/>
        <Btn onClick={closeCall}>Close window</Btn>
      </section>}
      {!receiver && !callRoom && <Recordings uid={me.id} slot={recordSlot} offerPrompts={!new URLSearchParams(location.search).has('window')}/>}
      {visible && !callRoom && (
        <div className="page calendar-view">
          <div className="page-head">
            <h1>{hub ? 'Meetings' : 'Calendar'}</h1>
            <div className="row">
              {hub && (
                <Btn icon={Phone} onClick={() => setPlan({ mode: 'now' })}>
                  Start call
                </Btn>
              )}
              <Btn
                kind="primary"
                icon={CalendarPlus}
                onClick={() => setPlan({ mode: 'schedule', day:hub?undefined:day })}
              >
                Schedule meeting
              </Btn>
            </div>
          </div>
          {hub && <div ref={setRecordSlot}/>}
          {hub && <Tabs values={['Upcoming', 'History','Transcriptions','Brainstorming']} value={listing} onChange={setListing} />}
          {archive ? <TranscriptArchive {...{api,me,now,rooms}}/> :
            hub && listing==='Brainstorming' ? <BrainstormArchive {...{api,me,now,rooms}}/> : <>
          {!history && current.length > 0 && (
            <div className="live-meetings">
              <b className="live-heading"><Video size={19}/> Live now</b>
              {current.map((m) => (
                <div key={m.id}>
                  <div><strong>{m.title}</strong><small>{members.find(p => p.id === m.host)?.name} · {m.end == null ? "No time limit" : "Until " + clock(m.end)}</small></div>
                  {joinButton(m)}
                </div>
              ))}
            </div>
          )}
          <div className={hub ? undefined : 'calendar-columns'}>
            {!hub && <Month day={day} select={select} rooms={upcoming} />}
            <section className="agenda-panel">
              <h2>
                {hub
                  ? history ? 'Meeting history' : 'Upcoming meetings'
                  : new Date(day + 'T12:00').toLocaleDateString(undefined, {
                      weekday: 'long',
                      month: 'long',
                      day: 'numeric',
                    })}
              </h2>
              {agenda.map((m) => (
                <article className="agenda-item" key={m.id}>
                  <Clock3 size={17} />
                  <div>
                    <small>
                      {hub &&
                        new Date(m.start).toLocaleDateString(undefined, {
                          month: 'short',
                          day: 'numeric',
                        }) + ' · '}
                      {m.recurrence && <Repeat2 size={13} aria-label="Repeating meeting"/>} {clock(m.start)} {m.end == null ? '· No time limit' : '– ' + clock(m.end)}
                    </small>
                    <h3>{m.title}</h3>
                    <small>
                      {members.find((p) => p.id === m.host)?.name} ·{' '}
                      {m.invited.length} invited ·{' '}
                      {m.auto ? 'Auto-admit' : 'Host admits'}
                    </small>
                  </div>
                  <div>
                    {history || meetingEnded(m, now) ? (
                      <small>{m.cancelled ? 'Cancelled' : 'Ended'}</small>
                    ) : now >= m.start ? (
                      joinButton(m)
                    ) : m.host === me.id ? (
                      <div className="row wrap">
                        <Btn onClick={() => setPlan({ meeting:m })}>Edit</Btn>
                        <Btn kind="danger" onClick={() => { job.setError(''); setDeleting(m); }}>Delete</Btn>
                      </div>
                    ) : (
                      <span>Scheduled</span>
                    )}
                  </div>
                </article>
              ))}
              {!agenda.length && (
                <div className="resource-empty">
                  <CalendarDays />
                  <h3>{history ? 'No past meetings' : 'No meetings scheduled'}</h3>
                </div>
              )}
            </section>
          </div></>}
        </div>
      )}
      {(error || job.error) && (visible || invite) && (
        <ErrorText error={error || job.error} />
      )}
      {plan && (
        <Plan
          {...{ api, me, members }}
          context={plan}
          close={() => setPlan(null)}
          created={async (m) => {
            select(dayKey(new Date(m.start)));
            if (m.channel && m.instant) window.dispatchEvent(new Event('monexus-channel-call'));
            if (m.instant) localStorage.setItem(seen(m.id, 'open'), '1');
            else tell(plan.meeting ? 'Meeting updated.' : 'Meeting scheduled.');
            setPlan(null);
          }}
        />
      )}
      {deleting && <Modal title="Delete meeting?" onClose={() => !job.busy && setDeleting(null)}>
        <div className="form-body"><p>Remove “{deleting.title}” {deleting.seriesId ? 'and its later occurrences ' : ''}from everyone’s upcoming meetings?</p>
          <ErrorText error={job.error}/></div>
        <footer>
          <Btn disabled={job.busy} onClick={() => setDeleting(null)}>Keep meeting</Btn>
          <Btn kind="danger" disabled={job.busy} onClick={() => job.run(async () => {
            await api.command('meeting.cancel', { id:deleting.id, rev:deleting.rev || 0, upcomingOnly:true, following:!!deleting.seriesId });
            setDeleting(null); tell('Meeting deleted.');
          })}>Delete meeting</Btn>
        </footer>
      </Modal>}
      {!desktop && incoming && policy && incomingMode.banner && !['Offline', 'Do Not Disturb'].includes(prefs.presence) &&
        !call &&
        createPortal(
          <div
            className="meeting-invite"
            role="alertdialog"
            aria-label={incoming.instant ? 'Incoming meeting call' : 'Meeting open now'}
          >
            <Avatar person={caller}/>
            <div>
              <h3>{caller?.name || 'A teammate'}</h3><p>{incoming.instant ? 'is inviting you to a meeting' : 'Scheduled meeting starting now'}</p><strong>{incoming.title}</strong>
              <div className="row">
                {joinButton(incoming)}
                <Btn kind="danger" disabled={job.busy} onClick={() => job.run(() => declineMeeting(incoming))}>Decline</Btn>
              </div>
              <ErrorText error={job.error} />
            </div>
          </div>,
          document.body,
        )}
      {call && (
        <Call
          key={call.session}
          {...{ api, me, members, now, onAttendance }}
          m={room}
          entry={call}
          exit={(msg) => {
            setCall(null); setJoined(null);
            if (msg) setJoinMessage(msg);
            else closeCall();
          }}
        />
      )}
    </>
  );
}
