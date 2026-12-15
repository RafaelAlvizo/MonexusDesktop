import {
  Contributions,
  AssistantConnection,
  profileImage,
} from './ConnectionSettings.jsx';
import React, { useEffect, useRef, useState } from 'react';
import { desktop,nativeAction } from '../native.mjs';
import { messageSound, messageVolume, messageSounds, playMessageSound } from '../messageSound.mjs';
import { ringtoneVolume, setRingtoneVolume, getMeetingRingtone, meetingRingtones, meetingSoundEnabled, ringMeeting, setMeetingRingtone, setMeetingSound } from '../meetingAudio.mjs';
import { Btn, Label, Check, Tabs, ErrorText, useJob } from '../ui.jsx';
import {
  eventGroups, deliverySetting, policyAllows, supportsInbox,
  eventNames,
  methods,
  presenceStates,
  onlineMode,
  isAdmin,
} from '../../functions/core/model.mjs';
function BannerDisplay() {
  const [displays,set]=useState(null);
  useEffect(()=>{
    const receive=e=>{if(e.data?.kind==='banner_displays') set(e.data);};
    const refresh=()=>nativeAction('list_displays');
    desktop.addEventListener('message',receive);window.addEventListener('focus',refresh);refresh();
    return ()=>{desktop.removeEventListener('message',receive);window.removeEventListener('focus',refresh);};
  },[]);
  return <Label name="Notification display on this computer"><select value={displays?.selected || ''} disabled={!displays}
    onChange={e=>nativeAction('banner_display',{display:e.target.value})}><option value="">Automatic</option>
    {displays?.selected && !displays.screens.some(s=>s.id===displays.selected) && <option value={displays.selected}>Disconnected display · using automatic placement</option>}
    {displays?.screens.map((s,i)=><option key={s.id} value={s.id}>Display {i+1} · {s.width} × {s.height}{s.primary?' · Primary':''}</option>)}</select></Label>;
}
const deliveryLabels = { inbox: 'Inbox', banner: 'Banner', sound: 'Sound' };
export function DeliveryOptions({ value, onChange, inherit = false, policy, personal = false }) {
  const [group, choose] = useState('Boards');
  function change(event, method, enabled) {
    onChange({ ...value, [event]: { ...value?.[event], [method]: enabled } });
  }
  return <section className="delivery-options">
    <Tabs values={Object.keys(eventGroups)} value={group} onChange={choose}/>
    {eventGroups[group].map(event => <div className="delivery-row" key={event}>
      <div><strong>{eventNames[event]}</strong>
        {event === 'mention' && <small>Inbox includes ticket mentions.</small>}
        {inherit && <small>{Object.keys(value?.[event] || {}).length ? 'Customized' : 'Uses defaults'}</small>}
      </div>
      <div className="delivery-controls">{methods.filter(m => m !== 'inbox' || supportsInbox(event)).map(method => {
        const allowed = policyAllows(policy, event, method);
        const locked = personal && !allowed;
        const checked = !locked && (deliverySetting(value, event, method) ?? allowed);
        return <label key={method} className={'delivery-choice' + (checked ? ' on' : '')}
          title={locked ? 'Turned off by your administrator' : deliveryLabels[method]}>
          <input type="checkbox" checked={checked} disabled={locked}
            aria-label={eventNames[event] + ' ' + method} onChange={e => change(event, method, e.target.checked)}/>
          {deliveryLabels[method]}</label>;
      })}
      {inherit && Object.keys(value?.[event] || {}).length > 0 &&
        <button className="text-btn" aria-label={'Use defaults for ' + eventNames[event]} onClick={() => {
          const next = { ...value }; delete next[event]; onChange(next);
        }}>Reset</button>}
      </div>
    </div>)}
  </section>;
}
export default function Preferences({
  api,
  me,
  members,
  contributions,
  prefs,
  onPrefs, policy, policyError,
  tell,

  signOut,
}) {
  const [section, choose] = useState('Profile'),
    [p, set] = useState({
      ...prefs,
      presence: onlineMode(prefs.presence),
    }),
    [photo, setPhoto] = useState(me?.photo || ''),
    [name, setName] = useState(me?.name || ''),
    [ringtone, setRingtone] = useState(() => meetingSoundEnabled(me.id, 'ringtone')),
    [ringtoneChoice, chooseRingtone] = useState(() => getMeetingRingtone(me.id)),
    [ringVolume, setRingVolume] = useState(() => ringtoneVolume(me.id)),
    [messageTone, chooseMessageTone] = useState(() => messageSound(me.id)),
    [msgVolume, setMsgVolume] = useState(() => messageVolume(me.id)),
    preview = useRef(null),
    job = useJob(),
    patch = (o) => set({ ...p, ...o });
  useEffect(() => () => preview.current?.(), [section]);
  const save = () =>
    job.run(async () => {
      await api.command('profile.save', { name, prefs: p, photo });
      localStorage.setItem('monexus.messageSound.' + me.id, messageTone);
      localStorage.setItem('monexus.messageVolume.' + me.id, String(msgVolume));
      onPrefs(p);
      tell('Settings saved.');
    });
  return (
    <div className="page">
      <div className="page-head">
        <div>
          <div className="eyebrow">Workspace</div>
          <h1>Settings</h1>
        </div>
        {section !== 'AI assistant' && section !== 'Access controls' && (
          <Btn kind="primary" onClick={save} disabled={job.busy}>
            Save settings
          </Btn>
        )}
      </div>
      <Tabs
        values={[
          'Profile',
          'Notifications',
          'AI assistant',
          ...(isAdmin(me) ? ['Access controls'] : []),
        ]}
        value={section}
        onChange={choose}
      />
      {section === 'AI assistant' ? (
        <AssistantConnection api={api} />
      ) : section === 'Access controls' ? (
        <Contributions {...{ api, me, members, contributions, tell }} />
      ) : section === 'Profile' ? (
        <div className="panel stack">
          <div className="section-line">
            <h2>Profile &amp; appearance</h2>
            <Btn disabled={job.busy} onClick={() => job.run(signOut)}>
              Sign out
            </Btn>
          </div>
          <div className="profile-picture">
            {photo && <img alt="Profile picture preview" src={photo} />}
            <Label name="Profile picture">
              <input
                type="file"
                accept="image/png,image/jpeg,image/webp"
                onChange={(e) => {
                  const file = e.target.files[0];
                  if (file)
                    job.run(async () => setPhoto(await profileImage(file)));
                }}
              />
            </Label>
            {photo && <Btn onClick={() => setPhoto('')}>Remove picture</Btn>}
          </div>
          <Check checked={!!p.clickSounds} onChange={e => patch({ clickSounds: e.target.checked })}>
            Play interface click sounds
          </Check>
          <div className="form-grid">
            <Label name="Display name">
              <input value={name} onChange={(e) => setName(e.target.value)} />
            </Label>
            <Label name="Email">
              <input value={me?.email || ''} disabled />
            </Label>
            <Label name="Presence">
              <select
                value={p.presence}
                onChange={(e) => patch({ presence: e.target.value })}
              >
                {presenceStates.map((s) => (
                  <option key={s} value={s}>
                    {s === 'system'
                      ? 'Match Windows'
                      : s.charAt(0).toUpperCase() + s.slice(1)}
                  </option>
                ))}
              </select>
            </Label>
            <Label name="Workspace colors">
              <select
                value={p.palette || 'forest'}
                onChange={(e) => patch({ palette: e.target.value })}
              >
                {['forest', 'ocean', 'plum', 'slate','pro'].map((color) => (
                  <option key={color} value={color}>
                    {color === 'pro' ? 'Pro color' : color[0].toUpperCase() + color.slice(1)}
                  </option>
                ))}
              </select>
            </Label>
            <Label name="Meeting theme"><select value={p.meetingTheme || 'app'} onChange={e => patch({meetingTheme:e.target.value})}>
              <option value="app">Match workspace</option><option value="light">Light</option><option value="dark">Dark</option>
            </select></Label>
            <Label name="Theme">
              <select
                value={p.theme}
                onChange={(e) => patch({ theme: e.target.value })}
              >
                {['system', 'light', 'dark'].map((s) => (
                  <option key={s} value={s}>
                    {s === 'system'
                      ? 'Match Windows'
                      : s.charAt(0).toUpperCase() + s.slice(1)}
                  </option>
                ))}
              </select>
            </Label>
          </div>
        </div>
      ) : (
        <div className="panel stack">
          <h2>Notifications</h2>
          <Check checked={p.showInboxBadge !== false} onChange={e => patch({ showInboxBadge: e.target.checked })}>
            Count unread Inbox items on the Inbox icon and app badge
          </Check>
          <Check
            checked={p.banners}
            onChange={(e) => patch({ banners: e.target.checked })}
          >
            Show a banner when an alert arrives
          </Check>
          <Check
            checked={p.sound}
            onChange={(e) => patch({ sound: e.target.checked })}
          >
            Play notification sounds
          </Check>
          <div className="row wrap">
            <Label name="Message sound on this device">
              <select value={messageTone} onChange={e => chooseMessageTone(e.target.value)}>
                {messageSounds.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
              </select>
            </Label>
            <Label name={'Message volume · ' + Math.round(msgVolume * 100) + '%'}>
              <input type="range" min="0" max="1" step=".01" value={msgVolume} onChange={e => setMsgVolume(Number(e.target.value))}/>
            </Label>
            <Btn onClick={() => { preview.current?.(); preview.current = playMessageSound(messageTone, msgVolume); }}>Preview message sound</Btn>
          </div>
          {desktop && <BannerDisplay/>}
          <div className="admission-option">
          {desktop && <Check checked={p.closedInvites !== false} onChange={e => patch({closedInvites:e.target.checked})}>
            Receive meeting invitations at Windows sign-in
          </Check>}
          <Check checked={ringtone} onChange={e => {
            setRingtone(e.target.checked);
            setMeetingSound(me.id, 'ringtone', e.target.checked);
            if (!e.target.checked) preview.current?.();
          }}>
            Ring for incoming calls and meeting starts on this device
          </Check>
          </div>
          <div className="row wrap">
            <Label name={'Ringtone volume · ' + Math.round(ringVolume * 100) + '%'}>
              <input type="range" min="0" max="1" step=".01" value={ringVolume} onChange={e => {
                const level = Number(e.target.value);
                setRingVolume(level);
                setRingtoneVolume(me.id, level);
              }} />
            </Label>
            <Label name="Meeting ringtone">
              <select value={ringtoneChoice} onChange={e => {
                chooseRingtone(e.target.value);
                setMeetingRingtone(me.id, e.target.value);
              }}>
                {meetingRingtones.map(tone => <option key={tone.id} value={tone.id}>{tone.name}</option>)}
              </select>
            </Label>
            <Btn onClick={() => {
              preview.current?.();
              preview.current = ringMeeting(null, ringtoneChoice, ringVolume);
            }}>Preview ringtone</Btn>
          </div>
          <div className="form-grid">
            <Label name="Banner color">
              <select
                value={p.preset}
                onChange={(e) => patch({ preset: e.target.value })}
              >
                {['forest', 'indigo', 'custom'].map((k) => (
                  <option key={k} value={k}>
                    {k.charAt(0).toUpperCase() + k.slice(1)}
                  </option>
                ))}
              </select>
            </Label>
            {p.preset === 'custom' && (
              <Label name="In-app banner color">
                <input
                  type="color"
                  value={p.color}
                  onChange={(e) => patch({ color: e.target.value })}
                />
              </Label>
            )}
          </div>
          <h3>Delivery by topic</h3>
          <p className="muted">Choose where each alert appears. Dimmed controls are turned off by your administrator. Do Not Disturb pauses banners and sounds.</p>
          {policy && <DeliveryOptions value={p.events} onChange={events => patch({ events })}
            policy={policy} inherit personal/>}
          <ErrorText error={policyError}/>
        </div>
      )}
      <ErrorText error={job.error} />
    </div>
  );
}
