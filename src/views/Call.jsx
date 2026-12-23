import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { LiveCaptions, TranscriptionSetup, useMeetingSpeech } from "./Transcriptions.jsx";
import { BrainstormPanel } from './Brainstorm.jsx';
import { Lightbulb, Captions, CircleDot, Presentation, Mic, MicOff, MonitorUp, PhoneOff, Settings2, Users, Video, VideoOff, Volume2, X, ImagePlus, Blend, Ban, Check as Tick, ChevronUp } from 'lucide-react';
import { Avatar, Btn, ErrorText, Check, Label, Modal, WindowPin, useJob } from '../ui.jsx';
import { meetingEnded, meetingModerator } from '../../functions/core/model.mjs';
import { meetingMix } from '../meetingMix.mjs';
import { Participants, ParticipantMenu, peerVolume } from './Participants.jsx';
import { protectPresentation } from '../sharePrivacy.mjs';
import { displayPicker } from '../displayPicker.mjs';
import { voiceRoom } from '../voice.mjs';
import { meetingHeartbeat, meetingRoster, watchMeetingState } from '../meetingSession.mjs';
import { callVideo } from '../callVideo.mjs';
import { CanvasEditor } from './Canvas.jsx';
import PresentWhiteboard from './PresentWhiteboard.jsx';
import { prepareAudioRecording, offerRecording, recordingDestination, saveRecording } from '../callRecording.mjs';
import { prepareBackground, processCamera } from '../cameraEffects.mjs';
import '../call.css';
import { joinChime, meetingSoundEnabled, setMeetingSound } from '../meetingAudio.mjs';
import { meetingPlayback } from '../meetingPlayback.mjs';
import { capturePreferredDevice, meetingPreference, rememberMeetingPreference } from '../meetingPreferences.mjs';
import { desktop, nativeAction } from '../native.mjs';

function Media({ stream }) {
  const ref = useRef();
  const track = stream?.getVideoTracks()[0];
  useEffect(() => {
    const el = ref.current;
    el.srcObject = track ? new MediaStream([track]) : null;
    if (track) el.play().catch(() => {});
    return () => { el.srcObject = null; };
  }, [track]);
  return <video ref={ref} muted autoPlay playsInline />;
}

function RoomAudio({ remote, volume, levels, uid, active, context, chime, reconnect, ready, recovering }) {
  const playback = useRef(null), heard = useRef(new Set());
  const [blocked, setBlocked] = useState(false), [suspended, setSuspended] = useState(false);
  useEffect(() => {
    const players = playback.current = meetingPlayback(setBlocked);
    return () => players.close();
  }, []);
  useEffect(() => {
    playback.current.sync(remote, id => volume * (levels[id] ?? peerVolume(uid, id)));
  }, [remote, volume, levels, uid]);
  useEffect(() => {
    if (!context) return;
    const check = () => setSuspended(context.state !== 'running');
    check();
    context.addEventListener('statechange', check);
    return () => context.removeEventListener('statechange', check);
  }, [context]);
  useEffect(() => {
    if (!context || !active.some(row => row.uid === uid)) return;
    // One cue for the initial roster, then one per batch of new admissions.
    // A heartbeat or the same session recovering is not a new arrival.
    const arrived = active.some(row => !heard.current.has(row.session));
    for (const row of active) heard.current.add(row.session);
    if (arrived && chime) joinChime(context, volume);
  }, [active, uid, context, chime, volume]);
  const needsAudio = blocked || suspended || !volume || !ready;
  const label = needsAudio ? 'Connect audio' : 'Reconnect audio';
  return <button type="button" className="connect-audio" data-alert={needsAudio || recovering || undefined}
    aria-label={label} title={label + ' without leaving the meeting'} onClick={() => {
      context?.resume().catch(() => {});
      playback.current.reconnect();
      reconnect(!needsAudio);
    }}>
    <Volume2 size={16}/><span>{recovering && !needsAudio ? 'Reconnecting…' : label}</span>
  </button>;
}
function Participant({ person, name, self, stream, visual, source, muted, state, context, mirror, onActions }) {
  const [speaking, setSpeaking] = useState(false);
  const track = stream?.getAudioTracks()[0];
  useEffect(() => {
    setSpeaking(false);
    if (!context || !track || muted || track.readyState === 'ended') return;
    const source = context.createMediaStreamSource(new MediaStream([track]));
    const meter = context.createAnalyser();
    meter.fftSize = 1024;
    source.connect(meter);
    const samples = new Float32Array(meter.fftSize);
    let lastSpeech = -Infinity;
    const timer = setInterval(() => {
      meter.getFloatTimeDomainData(samples);
      let sum = 0;
      for (const sample of samples) sum += sample * sample;
      if (Math.sqrt(sum / samples.length) > 0.019) lastSpeech = performance.now();
      setSpeaking(performance.now() - lastSpeech < 350);
    }, 100);
    return () => { clearInterval(timer); source.disconnect(); meter.disconnect(); };
  }, [track, muted, context]);
  const talking = speaking && !muted;
  const recovering = !self && ['failed','disconnected','reconnecting'].includes(state);
  return <div className={'call-tile' + (talking ? ' speaking' : '')} data-source={source || 'off'}
    onContextMenu={onActions && (e => { e.preventDefault(); onActions(e); })}
    data-mirror={self && source === 'camera' && mirror || undefined}>
    {onActions && <button className="tile-actions" title={'Actions for ' + name} aria-label={'Actions for ' + name} onClick={onActions}>•••</button>}
    {visual && source ? <Media stream={visual} /> : <Avatar person={person} />}
    <div className="tile-name">
      {muted ? <MicOff size={14} aria-label="Muted"/> : <Mic size={14} aria-label="Microphone on"/>}
      <strong>{name}{self ? ' (you)' : ''}</strong>
      <small className="tile-status" data-recovering={recovering || undefined}>{!self && state !== 'connected'
        ? recovering ? 'Reconnecting' : 'Connecting'
        : talking ? 'Speaking' : muted ? 'Muted' : 'Listening'}</small>
    </div>
  </div>;
}
function Tool({ icon: Icon, label, children, tone = '', ...props }) {
  return <button type="button" className={'call-tool ' + tone} aria-label={label} title={label} {...props}>
    <Icon size={22} strokeWidth={1.7}/><span>{children}</span>
  </button>;
}
function cameraPreferences(uid) {
  try {
    const saved = JSON.parse(localStorage.getItem('monexus.camera.' + uid)) || {};
    const image = typeof saved.image === 'string' && saved.image.startsWith('data:image/jpeg;base64,') ? saved.image : '';
    return { mirror: saved.mirror === true, image, mode: saved.mode === 'blur' || (image && saved.mode === 'image') ? saved.mode : 'none' };
  } catch { return { mirror:false, mode:'none', image:'' }; }
}
export default function Call({ api, me, members, m, entry, exit: closeRoom, now, onAttendance }) {
  const [rows, setRows] = useState([]),
    [remote, setRemote] = useState({}),
    [states, setStates] = useState({}),
    [mic, setMic] = useState(false),
    [visual, setVisual] = useState({ stream: null, source: '' }),
    [confirmClose, setConfirmClose] = useState(''),
    [cameraId, setCameraId] = useState(() => meetingPreference(me.id, 'camera', '')),
    [error, fail] = useState(''),
    [ready, setReady] = useState(false);
  const flushNotes = useRef(null);
  const [notesOpen, showNotes] = useState(null), [noteCount, setNoteCount] = useState(0);
  const [settings, showSettings] = useState(false),
    [input, setInput] = useState(() => meetingPreference(me.id, 'mic', '')),
    [devices, setDevices] = useState([]),
    [volume, setVolume] = useState(() => Math.max(0, Math.min(1, meetingPreference(me.id, 'volume', 1)))),
    [context, setContext] = useState(null);
  const [noise, setNoise] = useState(() => meetingSoundEnabled(me.id, 'noise'));
  const [chime, setChime] = useState(() => meetingSoundEnabled(me.id, 'join'));
  const [attempt, retryAudio] = useState(0);
  const [signalIssue, setSignalIssue] = useState(false);
  const supportsNoise = !!navigator.mediaDevices?.getSupportedConstraints?.().noiseSuppression;
  const [selectedShare, selectShare] = useState('');
  const shareJob = useJob();
  const [transcriptSetup,setTranscriptSetup]=useState(false), [speechTrack,setSpeechTrack]=useState(null);
  const [roster, setRoster] = useState(false), [menu, setMenu] = useState(null),
    [levels, setLevels] = useState({}), [toolsHidden, hideTools] = useState(false),
    [requests, setRequests] = useState([]);
  const mixer = useRef(null), audioContext = useRef(null), muteEpoch = useRef(0), handled = useRef(new Set());
  function volumeFor(uid, value) {
    setLevels(old => ({...old,[uid]:value}));
    localStorage.setItem('monexus.playback.' + me.id + '.' + uid, String(value));
  }
  const media = useRef(null),
    voice = useRef(null),
    video = useRef(null),
    pulses = useRef(null),
    alive = useRef(true),
    facts = useRef({ muted: true, sharing: false, camera: false }),
    job = useJob();
  const [appearance, setAppearance] = useState(() => cameraPreferences(me.id));
  const [applyingBackground, setApplyingBackground] = useState(false);
  const pref = useRef(appearance), upload = useRef(), panel = useRef(), settingsTrigger = useRef();
  function remember(next) {
    pref.current = next;
    setAppearance(next);
    try { localStorage.setItem('monexus.camera.' + me.id, JSON.stringify(next)); }
    catch { fail('Your camera settings apply to this call. This device could not save them for next time.'); }
  }
  async function chooseBackground(mode, image = pref.current.image) {
    setApplyingBackground(true);
    try {
      await video.current.background({ mode, image });
      remember({ ...pref.current, mode, image });
    } finally { setApplyingBackground(false); }
  }
  function openSettings(event, focus) {
    settingsTrigger.current = event.currentTarget;
    showSettings(focus || 'panel');
  }
  function closeSettings() { showSettings(false); settingsTrigger.current?.focus(); }
  useEffect(() => {
    if (!settings) return;
    const target = settings === 'panel' ? panel.current : panel.current?.querySelector('[data-device="' + settings + '"]');
    target?.focus();
  }, [settings]);
  const session = entry.session,
    command = (action, data = {}) =>
      api.command('meeting.' + action, { id: m.id, session, ...data });
  const self = rows.find((x) => x.uid === me.id && x.session === session);
  const recorder=useRef(null), finalizing=useRef(Promise.resolve());
  const sharedAudio=useRef(null), [soundShared,setSoundShared]=useState(false);
  function routePresentationAudio(track, presenting = false) {
    const prior=sharedAudio.current;
    if(prior)prior.track.removeEventListener('ended',prior.ended);
    const live=track && track.readyState==='live';
    const ended=()=>{if(sharedAudio.current?.track===track)routePresentationAudio(null, true);};
    sharedAudio.current=live?{track,ended}:null;
    if(live)track.addEventListener('ended',ended);
    mixer.current?.presentation(live?track:null, presenting);
    setSoundShared(!!live);
  }
  const leaving = useRef(false);
  const [recording, setRecording] = useState(false);
  const [boardPicker, chooseBoard] = useState(false);
  const [stage, setStage] = useState('board');
  const latestTracks = useRef([]);
  latestTracks.current = [mixer.current?.track, ...Object.values(remote).flatMap(stream => stream?.getAudioTracks() || [])].filter(Boolean);
  useEffect(() => { recorder.current?.sync(latestTracks.current); });

  async function stopRecording(announce=true,prompt=false) {
    const current=recorder.current;
    if(!current)return finalizing.current;
    const finished=current.stop();
    const destination=prompt?recordingDestination(current.name):null;
    recorder.current=null;setRecording(false);
    const status=announce?command('recording',{active:false}).catch(e=>fail(e.message)):Promise.resolve();
    finalizing.current=finished.then(record=>{
      if(record && !prompt)offerRecording(record,true);
      return record;
    });
    const record=await finalizing.current;
    if(record && destination){
      try {await saveRecording(record,destination);}
      finally {offerRecording(record);}
    }
    await status;
  }

  async function toggleRecording() {
    if (recorder.current) return stopRecording(true,true);
    let local;
    try {
      local = await prepareAudioRecording(m.title, me.id, error => {
        fail(error.message);
        stopRecording().catch(err => fail(err.message));
      });
      if (!alive.current || leaving.current) {
        await local.stop();
        return;
      }
      await command('recording', { active: true });
      if (!alive.current || leaving.current) {
        await local.stop();
        await command('recording', { active: false }).catch(() => {});
        return;
      }
      recorder.current = local;
      local.sync(latestTracks.current);
      local.start();
      setRecording(true);
    } catch (error) {
      if (local) {
        await local.stop().catch(() => {});
        recorder.current = null;
        await command('recording', { active: false }).catch(() => {});
      }
      if (error.name !== 'AbortError') throw error;
    }
  }
  useEffect(() => () => {recorder.current?.stop().then(record=>offerRecording(record,true)).catch(()=>{});}, []);
  async function exit(message) {
    video.current?.cancelPicker();
    try { await Promise.all([stopRecording(false),drainSpeech()]); }
    catch (error) { message = error.message; }
    closeRoom(message);
  }
  async function leave() {
    if (leaving.current) return;
    leaving.current = true;
    try { await flushNotes.current?.(); await Promise.all([stopRecording(false,true),drainSpeech()]); await command('leave'); await exit(); }
    catch (e) { leaving.current = false; throw e; }
  }
  useEffect(() => {
    let live = true, release;
    const refresh = () => api.meetingExit(m.id, session).then(fn => { if (live) release = fn; }).catch(() => {});
    refresh();
    const timer = setInterval(refresh, 30 * 60 * 1000);
    const unload = event => { if (!event.persisted && !leaving.current) release?.(); };
    const close = e => {
      if (e.data?.kind === 'close_call') { video.current?.cancelPicker(); setConfirmClose(me.id === m.host ? 'end' : 'leave'); }
      if (e.data?.kind === 'workspace_shutdown') {
        video.current?.cancelPicker();
        leaving.current = true;
        Promise.all([stopRecording(false),drainSpeech(),flushNotes.current?.()]).catch(() => {}).finally(() => { release?.(); nativeAction('close_window'); });
      }
    };
    const beforeUnload = e => { if (!leaving.current) { e.preventDefault(); e.returnValue = ''; } };
    if (!desktop) window.addEventListener('beforeunload', beforeUnload);
    nativeAction('call_active', { active: true });
    desktop?.addEventListener('message', close);
    window.addEventListener('pagehide', unload);
    return () => {
      live = false; clearInterval(timer); window.removeEventListener('pagehide', unload);
      desktop?.removeEventListener('message', close);
      window.removeEventListener('beforeunload', beforeUnload);
      nativeAction('call_active', { active: false });
    };
  }, [session]);
  const admitted = (self?.status || entry.status) === 'admitted';
  const attending = admitted && !meetingEnded(m, now);
  const brainstorming = attending && !settings && (notesOpen ?? noteCount>0);
  const transcription=attending ? m.transcription : null;
  useEffect(() => {
    nativeAction('meeting_shortcuts', {enabled:attending && ready});
    return () => nativeAction('meeting_shortcuts', {enabled:false});
  }, [attending,ready]);
  useEffect(() => {
    onAttendance(attending);
    return () => onAttendance(false);
  }, [attending, onAttendance]);
  useEffect(() => {
    if (!admitted || !window.AudioContext) return;
    const audio = new AudioContext({sampleRate:48000});
    const resume = () => { if (['suspended','interrupted'].includes(audio.state)) audio.resume().catch(() => {}); };
    audio.addEventListener('statechange',resume);
    window.addEventListener('focus',resume);
    resume();
    document.addEventListener('click', resume);
    audioContext.current = audio;
    setContext(audio);
    return () => { audio.removeEventListener('statechange',resume); window.removeEventListener('focus',resume); document.removeEventListener('click', resume); mixer.current?.close(); mixer.current = null; audioContext.current = null; audio.close().catch(() => {}); };
  }, [admitted]);
  useEffect(() => {
    const mediaDevices = navigator.mediaDevices;
    if (!settings || !mediaDevices?.enumerateDevices) return;
    let live = true;
    const refresh = () => mediaDevices.enumerateDevices().then(all => {
      if (live) setDevices(all.filter(d => d.deviceId && d.deviceId !== 'default'));
    }).catch(e => { if (live) fail(e.message); });
    refresh();
    mediaDevices.addEventListener('devicechange', refresh);
    return () => { live = false; mediaDevices.removeEventListener('devicechange', refresh); };
  }, [settings, mic, visual.source]);
  const active = meetingRoster(rows, now, me.id, row => media.current?.connected(row)),
    host = me.id === m.host,
    moderator = meetingModerator(m, me);
  const drainSpeech=useMeetingSpeech({api,room:m.id,session,uid:me.id,run:transcription,context,
    track:mic ? speechTrack : null,remote,active,report:message=>fail('Transcription: '+message)});
  const peerName = (id) =>
    members.find((x) => x.id === id)?.name || 'Team member';
  const sourceFor = x => x.uid === me.id ? visual.source : x.sharing ? 'screen' : x.camera ? 'camera' : '';
  const shares = active.filter(x => sourceFor(x) === 'screen');
  const presenter = shares.find(x => x.uid === selectedShare) || shares[0];
  const sharedBoard=active.some(x=>x.uid===m.whiteboard?.by && x.session===m.whiteboard?.session) ? m.whiteboard : null;
  const boardOnStage=sharedBoard && (!presenter || stage==='board');
  useEffect(()=>{if(m.whiteboard)setStage('board');},[m.whiteboard?.id,m.whiteboard?.session]);
  const recordingNames=active.filter(x=>x.uid===me.id ? recording : x.recording).map(x=>peerName(x.uid));
  const [reconnecting, setReconnecting] = useState(false);
  function pulse() {
    return pulses.current?.update() ?? Promise.resolve();
  }
  useEffect(() => {
    alive.current = true;
    const heartbeat = pulses.current = meetingHeartbeat(
      () => !leaving.current && command('pulse', { ...facts.current, resume:true }),
      connected => setReconnecting(!connected),
      e => {
        if (!leaving.current) exit(e.code === 'functions/permission-denied'
          ? 'Your meeting session expired or access changed. Join again if you still have access.' : e.message);
      },
    );
    const off = watchMeetingState(
      (next, error) => api.watchRoom(m.id, next, error),
      (list) => {
        setRows(list);
        const own = list.find((x) => x.uid === me.id);
        if ((own && own.session !== session) || ['removed', 'declined'].includes(own?.status))
          exit(
            own?.status === 'removed' ? 'You were removed from the meeting.' : own?.status === 'declined'
              ? 'The host declined your request.'
              : 'Your meeting session has changed.',
          );
      },
    );
    const check = () => {
      heartbeat.wake();
      media.current?.checkConnections();
    };
    const online = () => {
      heartbeat.update();
      media.current?.checkConnections();
    };
    const wake = e => { if (e.data?.kind === 'meeting_wake') check(); };
    desktop?.addEventListener('message', wake);
    window.addEventListener('online', online);
    window.addEventListener('pageshow', check);
    window.addEventListener('focus', check);
    document.addEventListener('visibilitychange', check);
    return () => {
      alive.current = false;
      off();
      heartbeat.close();
      pulses.current = null;
      voice.current?.getTracks().forEach((t) => t.stop());
      desktop?.removeEventListener('message', wake);
      window.removeEventListener('online', online);
      window.removeEventListener('pageshow', check);
      window.removeEventListener('focus', check);
      document.removeEventListener('visibilitychange', check);
      if (!leaving.current) command('leave').catch(() => {});
    };
  }, [api, m.id, session]);
  useEffect(() => {
    if (m.removed?.includes(me.id) && m.removedSessions?.[me.id] === session && !leaving.current) { leaving.current = true; exit('You were removed from the meeting.'); return; }
    if (meetingEnded(m, now) && !leaving.current) { leaving.current = true; command('leave').catch(() => {}); exit(); }
  }, [m.ended, m.end, m.removed, now]);
  useEffect(() => {
    if (!admitted) return;
    let live = true, engine, retry;
    (entry.ice?.length ? Promise.resolve(entry.ice) : command('ice'))
      .then((ice) => {
        if (!live) return;
        engine = voiceRoom({
          api,
          room: m.id,
          session,
          ice,
          micOn: () => !facts.current.muted,
          onRemote: (uid, stream) => {
            if (live) setRemote((old) => ({ ...old, [uid]: stream }));
          },
          onState: (uid, status) => {
            if (!live) return;
            if (status === 'connected') setSignalIssue(false);
            setStates((old) => ({ ...old, [uid]: status }));
          },
          onError: () => { if (live) setSignalIssue(true); },
          onListening: () => { if (live) setSignalIssue(false); },
        });
        media.current = engine;
        video.current = callVideo({
          devices: navigator.mediaDevices, picker: displayPicker(), initialDeviceId: cameraId,
          initialEffect: pref.current, processCamera, protect: protectPresentation,
          send: track => engine.video(track),
          sendAudio: async (track, presenting) => {
            if (track) await ensureMixer();
            routePresentationAudio(track, presenting);
          },
          changed: next => {
            if (!live) return;
            setVisual(next);
            if (next.source !== 'screen') hideTools(false);
            facts.current.camera = next.source === 'camera';
            facts.current.sharing = next.source === 'screen';
            pulse().catch(e => { if (live) fail(e.message); });
          },
          failed: e => { if (live) fail(e.message); },
        });
        setSignalIssue(false);
        setReady(true);
      })
      .catch(() => {
        if (!live) return;
        setSignalIssue(true);
        retry = setTimeout(() => retryAudio(n => n + 1), 1500);
      });
    return () => {
      live = false;
      clearTimeout(retry);
      video.current?.close();
      routePresentationAudio(null);
      video.current = null;
      engine?.close();
      setReady(false);
      media.current = null;
    };
  }, [api, m.id, admitted, session, attempt]);
  useEffect(() => {
    if (ready) media.current?.sync(active);
  }, [rows, ready, now]);
  const appliedDevices = useRef(false);
  useEffect(()=>{
    if (!ready || appliedDevices.current || !entry.devices) return;
    appliedDevices.current=true;
    if(entry.devices.camera) video.current.camera().catch(e=>fail(e.message));
    if(entry.devices.mic) toggleMic().catch(e=>fail(e.message));
  },[ready,entry.devices]);
  async function ensureMixer() {
    const audio = audioContext.current;
    if (!audio || !media.current) throw Error('Audio is still connecting. Try again.');
    if (audio.state === 'suspended') await audio.resume();
    if (!alive.current || !media.current) throw Error('The call has ended.');
    if (!mixer.current) {
      const next = meetingMix(audio);
      if (facts.current.sharing) next.presentation(sharedAudio.current?.track, true);
      mixer.current = next;
      try { await media.current.microphone(next.track); }
      catch (e) { next.close(); mixer.current = null; throw e; }
    }
    return mixer.current;
  }
  function reconnectAudio(rebuild) {
    const level = volume || 1;
    if (!volume) {
      setVolume(level);
      rememberMeetingPreference(me.id, 'volume', level);
    }
    joinChime(audioContext.current, level);
    pulse();
    if (!media.current) { retryAudio(n => n + 1); return; }
    if (rebuild) {
      // Rewire the existing capture without asking for permission or unmuting.
      if (speechTrack?.readyState === 'live') mixer.current?.microphone(speechTrack, noise);
      media.current.reconnect();
    }
  }
  useEffect(() => {
    if (!ready || m.end != null) return;
    const refresh = () => command('ice').then(ice => media.current?.updateIce(ice)).catch(e => fail(e.message));
    const timer = setInterval(refresh, 12 * 3600000);
    return () => clearInterval(timer);
  }, [ready, m.id, session, m.end]);
  async function captureMicrophone(deviceId, enabled, { suppressNoise = noise, changingNoise = false, exact = false } = {}) {
    const epoch = muteEpoch.current;
    async function acquire(id) {
      const audio = { echoCancellation: true, autoGainControl:true, channelCount:1 };
      if (id) audio.deviceId = { exact: id };
      if (supportsNoise) audio.noiseSuppression = { ideal: suppressNoise };
      try { return await navigator.mediaDevices.getUserMedia({ audio, video: false }); }
      catch (e) {
        if (e.name !== 'OverconstrainedError' || e.constraint !== 'noiseSuppression') throw e;
        if (changingNoise) throw Error('This microphone cannot use that noise cancellation setting.');
        delete audio.noiseSuppression;
        return navigator.mediaDevices.getUserMedia({ audio, video: false });
      }
    }
    const stream = await (exact ? acquire(deviceId) : capturePreferredDevice(deviceId, acquire));
    const track = stream.getAudioTracks()[0];
    track.enabled = enabled && epoch === muteEpoch.current;
    try {
      if (!alive.current) return;
      const mix = await ensureMixer();
      if (!alive.current) return;
      track.enabled = enabled && epoch === muteEpoch.current;
      mix.microphone(track, suppressNoise);
      voice.current?.getTracks().forEach(t => t.stop());
      voice.current = stream;
      setSpeechTrack(track);
      track.addEventListener('ended',()=>{
        if (!alive.current || voice.current!==stream || facts.current.muted) return;
        facts.current.muted=true;
        setMic(false);
        pulse().catch(e=>fail(e.message));
        fail('Microphone disconnected. Choose a microphone in Call settings and unmute.');
      },{once:true});
    } finally {
      if (voice.current !== stream) stream.getTracks().forEach(t => t.stop());
    }
  }
  async function toggleMic() {
    const epoch = muteEpoch.current;
    if (
      !voice.current ||
      voice.current.getAudioTracks()[0]?.readyState === 'ended'
    ) {
      await captureMicrophone(input, !mic);
      if (!alive.current) return;
    }
    const track = voice.current.getAudioTracks()[0];
    track.enabled = !mic && epoch === muteEpoch.current;
    facts.current.muted = !track.enabled;
    setMic(track.enabled);
    await pulse();
  }
  function toggleShare(surface = 'window') {
    if (shareJob.busy) { video.current?.cancelPicker(); return; }
    return shareJob.run(() => video.current?.share(surface));
  }
  function openActions(e, x) {
    const rect = e.currentTarget.getBoundingClientRect();
    setMenu({ target:x.uid, session:x.session,
      x: Math.max(4, Math.min(innerWidth - 238, e.clientX || rect.left)),
      y: Math.max(4, Math.min(innerHeight - 350, e.clientY || rect.bottom)) });
  }
  function moderate(x, control) {
    return command('moderate', { target:x.uid, targetSession:x.session, control, requestId:crypto.randomUUID() });
  }
  useEffect(() => {
    if (!ready) return;
    for (const request of Object.values(self?.controls || {})) {
      if (handled.current.has(request.id)) continue;
      handled.current.add(request.id);
      const slot = ['mute','unmute'].includes(request.action) ? 'mic' : 'video';
      if (request.action !== 'stopShare') setRequests(old => old.filter(r => r.slot !== slot));
      if (request.action === 'mute') {
        muteEpoch.current++;
        if (voice.current) voice.current.getAudioTracks().forEach(t => { t.enabled=false; });
        facts.current.muted = true; setMic(false); pulse().catch(e => fail(e.message));
      } else if (request.action === 'videoOff') video.current.stopCamera().catch(e => fail(e.message));
      else if (request.action === 'stopShare') video.current.stopScreen().catch(e => fail(e.message));
      else setRequests(old => [...old, {...request, slot}]);
    }
  }, [self?.controls, ready]);
  useEffect(() => {
    function shortcut(action) {
      if (!ready || !admitted || job.busy || confirmClose) return;
      if (action === 'mic') job.run(toggleMic);
      else toggleShare();
    }
    const key = e => {
      if (!e.altKey || e.ctrlKey || e.shiftKey || e.metaKey || !['KeyA','KeyS'].includes(e.code)) return;
      e.preventDefault();
      if (!e.repeat) shortcut(e.code === 'KeyA' ? 'mic' : 'share');
    };
    const native = e => { if (e.data?.kind === 'meeting_shortcut') shortcut(e.data.action); };
    window.addEventListener('keydown',key); desktop?.addEventListener('message',native);
    return () => { window.removeEventListener('keydown',key); desktop?.removeEventListener('message',native); };
  });
  async function finish() {
    if (confirmClose === 'leave') return leave();
    leaving.current = true;
    try { await flushNotes.current?.(); const saving=stopRecording(false,true); await command('end'); await saving; await exit(); }
    catch (e) { leaving.current = false; throw e; }
  }
  useEffect(() => {
    if (!desktop || visual.source !== 'screen') return;
    nativeAction('share_controls', { sharing: true, mic, busy: job.busy, moderator, recording, transcribing:!!transcription });
  }, [visual.source, mic, job.busy, moderator, recording, !!transcription]);
  useEffect(() => {
    if (!desktop || visual.source !== 'screen') return;
    function receive(e) {
      if (e.data?.kind !== 'share_control') return;
      switch (e.data.action) {
        case 'mic': if (!job.busy) job.run(toggleMic); break;
        case 'stop': if (!job.busy) job.run(() => video.current.stopScreen()); break;
        case 'settings': showSettings('mic'); break;
        case 'participants': setRoster(v => !v); break;
        case 'whiteboard': chooseBoard(true); break;
        case 'record': if (!job.busy) job.run(toggleRecording); break;
        case 'transcript': if (moderator && !job.busy) {
          if (transcription) job.run(() => api.command('transcript.stop',{room:m.id,session,run:transcription.id}));
          else setTranscriptSetup(true);
        } break;
        case 'end': setConfirmClose(host ? 'end' : 'leave'); break;
      }
    }
    desktop.addEventListener('message', receive);
    return () => desktop.removeEventListener('message', receive);
  });
  useEffect(() => {
    if (visual.source === 'screen') return () => nativeAction('share_controls', { sharing: false });
  }, [visual.source]);
  return createPortal(
    <div
      className="call-overlay"
      role="dialog"
      aria-modal="true"
      aria-label={m.title}
    >
      <header className="call-header">
        <div className="meeting-identity"><span className="meeting-mark" aria-hidden="true">M</span><h2>{m.title}</h2></div>
        <div className="meeting-info">{visual.source === 'screen' && !desktop && <Btn onClick={() => hideTools(!toolsHidden)}>{toolsHidden ? 'Show controls' : 'Hide controls'}</Btn>}{soundShared && <span className="share-audio-status" role="status">Sharing audio</span>}{recordingNames.length>0 && <span className="recording-indicator" role="status" title={recordingNames.join(', ')}>Recording · {recordingNames.join(', ')}</span>}{attending && <button type="button" className="brain-toggle" aria-label="Brainstorming" aria-expanded={brainstorming}
          onClick={()=>{showSettings(false);showNotes(!brainstorming)}}><Lightbulb size={16}/><span>Brainstorming</span>{noteCount>0 && <b>{noteCount}</b>}</button>}
          {attending && <RoomAudio {...{remote, volume, levels, active, context, chime, ready}} uid={me.id}
            recovering={signalIssue || active.some(x => x.uid !== me.id && ['disconnected','reconnecting','failed'].includes(states[x.uid]))}
            reconnect={reconnectAudio}/>}
          <span aria-label={active.length + ' in call'}><Users size={15}/>{active.length}</span><WindowPin /></div>
      </header>
      <main className={'call-main' + (settings ? ' with-settings' : brainstorming ? ' with-brainstorm' : '')}>
        {settings && admitted && <section className="call-settings" aria-label="Call settings" ref={panel} tabIndex={-1}
          onKeyDown={e => { if (e.key === 'Escape') { e.preventDefault(); closeSettings(); } }}>
          <header><h3>Call settings</h3><button className="call-icon" type="button" aria-label="Done" title="Close settings" onClick={closeSettings}><X size={19}/></button></header>
          <div className="call-settings-body">
          <h4>Camera &amp; background</h4>
          <div className="camera-preview" data-mirror={appearance.mirror || undefined}>
            {visual.source === 'camera' ? <Media stream={visual.stream}/> : <><Avatar person={me}/><small>{visual.source === 'screen' ? 'Sharing your screen' : 'Camera is off'}</small></>}
          </div>
          <Label name="Camera">
            <select data-device="camera" value={cameraId} disabled={!ready || job.busy} onChange={e => {
              const id = e.target.value;
              job.run(async () => {
                await video.current.select(id);
                setCameraId(id);
                rememberMeetingPreference(me.id, 'camera', id);
              });
            }}>
              <option value="">System default</option>
              {cameraId && !devices.some(d => d.kind === 'videoinput' && d.deviceId === cameraId) &&
                <option value={cameraId}>Preferred camera (system default if unavailable)</option>}
              {devices.filter(d => d.kind === 'videoinput').map((d,i) =>
                <option key={d.deviceId} value={d.deviceId}>{d.label || 'Camera ' + (i+1)}</option>)}
            </select>
          </Label>
          <Check checked={appearance.mirror} onChange={e => remember({ ...pref.current, mirror:e.target.checked })}>Mirror my self-view</Check>
          <fieldset className="background-choices" disabled={!ready || job.busy}><legend>Background</legend>
            {[['none','None',Ban],['blur','Blur',Blend],...(appearance.image ? [['image','My image',null]] : [])].map(([mode,name,Icon]) =>
              <button type="button" key={mode} aria-pressed={appearance.mode === mode} onClick={() => job.run(() => chooseBackground(mode))}>
                <span className={'effect-swatch ' + mode}>{Icon ? <Icon size={21}/> : <img alt="" src={appearance.image}/>}
                  {appearance.mode === mode && <i><Tick size={11}/></i>}</span>{name}
              </button>)}
            <button type="button" onClick={() => upload.current.click()} aria-label="Upload background image"><span className="effect-swatch upload"><ImagePlus size={21}/></span>Upload</button>
          </fieldset>
          {applyingBackground && <small role="status">Applying background…</small>}
          <input type="file" hidden ref={upload} accept="image/jpeg,image/png,image/webp" aria-label="Background image file" onChange={e => {
            const file=e.target.files?.[0]; e.target.value='';
            if (file) job.run(async () => chooseBackground('image', await prepareBackground(file)));
          }}/>
          <h4>Audio</h4>
          <Check checked={chime} onChange={e => {
            setMeetingSound(me.id, 'join', e.target.checked);
            setChime(e.target.checked);
          }}>Play a sound when someone joins</Check>
          <Label name="Microphone">
            <select data-device="mic" value={input} disabled={job.busy} onChange={e => {
              const device = e.target.value;
              job.run(async () => {
                if (voice.current) await captureMicrophone(device, mic, { exact: true });
                setInput(device);
                rememberMeetingPreference(me.id, 'mic', device);
              });
            }}>
              <option value="">System default</option>
              {input && !devices.some(d => d.kind === 'audioinput' && d.deviceId === input) &&
                <option value={input}>Preferred microphone (system default if unavailable)</option>}
              {devices.filter(d => d.kind === 'audioinput').map((d, i) => <option value={d.deviceId} key={d.deviceId}>{d.label || 'Microphone ' + (i + 1)}</option>)}
            </select>
          </Label>
          <Check checked={noise} disabled={job.busy} onChange={e => {
            const next = e.target.checked;
            job.run(async () => {
              setNoise(next);
              try {
                if (voice.current?.getAudioTracks()[0]?.readyState === 'live')
                  await captureMicrophone(input, mic, { suppressNoise: next, changingNoise: true });
                setMeetingSound(me.id, 'noise', next);
              } catch (e) { setNoise(!next); throw e; }
            });
          }}>Noise cancellation</Check>
          <Label name={'Speaker volume · ' + Math.round(volume * 100) + '%'}>
            <input type="range" min="0" max="1" step=".01" value={volume}
              onChange={e => {
                const next = Number(e.target.value);
                setVolume(next);
                rememberMeetingPreference(me.id, 'volume', next);
              }}/>
          </Label>
          {host && <h4>Admission</h4>}
          {host && <Check checked={m.auto} onChange={e => {
            const auto = e.target.checked;
            job.run(async () => {
              await command('policy', { auto });
              rememberMeetingPreference(me.id, 'autoAdmit', auto);
            });
          }} disabled={job.busy}>
            {m.channel && !m.channel.startsWith('dm_') ? 'Automatically admit guests and channel members' : 'Automatically admit invited people'}
          </Check>}
          <ErrorText error={error || job.error} />
          </div>
        </section>}
        <div className={"meeting-stage" + (presenter || sharedBoard ? " presenting" : "")}>
        {reconnecting && <small role="status">Reconnecting to the meeting…</small>}
        {!admitted ? (
          <div className="lobby">
            <Users size={40} />
            <h2>Waiting for admission</h2>
            <p>{peerName(m.host)} can let you into this meeting.</p>
          </div>
        ) : (
          <>
            <div className="call-tiles" style={{
              '--people': active.length || 1,
              '--cols': active.length > 4 ? 3 : 2, '--rows': Math.ceil(active.length / (active.length > 4 ? 3 : 2)),
              '--narrow-rows': Math.ceil(active.length / 2),
            }} data-count={active.length} data-sharing={!!(presenter || sharedBoard) || undefined}>
              {active.map((x) => (
                <Participant key={x.session} person={members.find(p => p.id === x.uid)}
                  onActions={x.uid === me.id ? undefined : e => openActions(e, x)} name={peerName(x.uid)} self={x.uid === me.id} mirror={appearance.mirror} context={context}
                  stream={x.uid === me.id ? voice.current : remote[x.uid]}
                  visual={x.uid === me.id ? visual.stream : remote[x.uid]}
                  source={sourceFor(x) === 'screen' ? '' : sourceFor(x)}
                  muted={x.uid === me.id ? !mic : x.muted} state={states[x.uid]} />
              ))}
            </div>
            {sharedBoard && <div className="wb-call-actions">
              {presenter && <><button aria-pressed={!!boardOnStage} onClick={()=>setStage('board')}>Whiteboard</button><button aria-pressed={!boardOnStage} onClick={()=>setStage('screen')}>Shared screen</button></>}
              {(host || sharedBoard.by===me.id) && <button onClick={()=>job.run(()=>command('whiteboard',{canvas:''}))}>Stop whiteboard sharing</button>}
            </div>}
            {boardOnStage && <CanvasEditor key={sharedBoard.id} {...{api,me,members,session}} id={sharedBoard.id} room={m.id}/>}
            {presenter && !boardOnStage && <section className="shared-content" aria-label="Shared screen">
              <div className="share-sources">
                {shares.length === 1 ? <span><MonitorUp size={14}/>{presenter.uid === me.id ? 'Your screen' : peerName(presenter.uid) + '’s screen'}</span> :
                  shares.map(x => <button key={x.session} aria-pressed={presenter.uid === x.uid} onClick={() => selectShare(x.uid)}>
                    <MonitorUp size={14}/>{x.uid === me.id ? 'Your screen' : peerName(x.uid) + '’s screen'}</button>)}
              </div>
              <div className="call-tile presentation-video" data-source="screen">
                <Media stream={presenter.uid === me.id ? visual.stream : remote[presenter.uid]} />
              </div>
            </section>}
          </>
        )}
        {moderator && rows.some(x => x.status === 'waiting' && x.seen > now - 90000) && (
          <div className="meeting-admission">
            {rows
              .filter((x) => x.status === 'waiting' && x.seen > now - 90000)
              .map((x) => (
                <div className="row" key={x.uid}>
                  <b>{peerName(x.uid)}</b> is waiting
                  <Btn
                    disabled={job.busy}
                    onClick={() =>
                      job.run(() =>
                        command('admit', {
                          target: x.uid,
                          targetSession: x.session,
                        }),
                      )
                    }
                  >
                    Admit
                  </Btn>
                  <Btn
                    disabled={job.busy}
                    onClick={() =>
                      job.run(() =>
                        command('admit', {
                          target: x.uid,
                          targetSession: x.session,
                          accept: false,
                        }),
                      )
                    }
                  >
                    Decline request
                  </Btn>
                </div>
              ))}
          </div>
        )}
        {!settings && <ErrorText error={error || job.error || shareJob.error} />}
        </div>
        {attending && <BrainstormPanel {...{api,m,me,session}} open={brainstorming} onCount={setNoteCount}
          minimize={()=>showNotes(false)} flushRef={flushNotes}/>}
      </main>
      {transcription && <LiveCaptions key={transcription.id} api={api} run={transcription}/>}
      {!(visual.source === 'screen' && (desktop || toolsHidden)) && <footer className="call-controls">
        {admitted && <>
          <div className="device-tools">
            <div className="split-tool"><Tool icon={mic ? Mic : MicOff} label={mic ? 'Mute' : 'Unmute'} tone={mic ? '' : 'device-off'}
              disabled={!ready || job.busy} onClick={() => job.run(toggleMic)}>Audio</Tool>
              <button className="device-chevron" aria-label="Microphone settings" title="Microphone settings" onClick={e => openSettings(e,'mic')}><ChevronUp size={14}/></button></div>
            <div className="split-tool"><Tool icon={visual.source === 'camera' ? Video : VideoOff} tone={visual.source === 'camera' ? '' : 'device-off'}
              label={visual.source === 'camera' ? 'Turn camera off' : 'Turn camera on'} disabled={!ready || job.busy || visual.source === 'screen'}
              onClick={() => job.run(() => video.current.camera())}>Video</Tool>
              <button className="device-chevron" aria-label="Video settings" title="Video settings" onClick={e => openSettings(e,'camera')}><ChevronUp size={14}/></button></div>
          </div>
          <div className="meeting-tools">
            <Tool icon={MonitorUp} label={visual.source === 'screen' ? 'Stop sharing' : shareJob.busy ? 'Cancel sharing selection' : 'Share an app or window'} tone="share-tool" aria-pressed={visual.source === 'screen'}
              disabled={!ready || (job.busy && !shareJob.busy)} onClick={() => toggleShare()}>{visual.source === 'screen' ? 'Stop share' : shareJob.busy ? 'Cancel share' : 'App or window'}</Tool>
            {visual.source !== 'screen' && <Tool icon={MonitorUp} label="Share entire screen (desktop notifications may be visible)"
              disabled={!ready || job.busy || shareJob.busy} onClick={() => toggleShare('monitor')}>Entire screen</Tool>}
            <Tool icon={Presentation} label="Share a whiteboard" disabled={!ready || job.busy} onClick={()=>chooseBoard(true)}>Whiteboard</Tool>
            <Tool icon={CircleDot} tone={recording?'recording-indicator':''} label={recording?'Stop audio recording':'Record meeting audio'} aria-pressed={recording}
              disabled={!ready || job.busy} onClick={()=>job.run(toggleRecording)}>{recording?'Stop recording':'Record'}</Tool>
            {moderator && <Tool icon={Captions} label={transcription ? 'Stop transcription' : 'Transcription'} aria-pressed={!!transcription}
              disabled={job.busy} onClick={()=>transcription ? job.run(()=>api.command('transcript.stop',{room:m.id,session,run:transcription.id})) : setTranscriptSetup(true)}>
              {transcription ? 'Stop transcript' : 'Transcription'}</Tool>}
            <Tool icon={Users} label="Participants" aria-expanded={roster} onClick={() => setRoster(v => !v)}>Participants</Tool>
            <Tool icon={Settings2} label="Call settings" aria-expanded={!!settings} onClick={e => settings ? closeSettings() : openSettings(e)}>Settings</Tool>
          </div>
        </>}
        <Tool icon={PhoneOff} tone="exit-tool" label={host ? 'End for everyone' : 'Leave meeting'} disabled={job.busy}
          onClick={() => { video.current?.cancelPicker(); setConfirmClose(host ? 'end' : 'leave'); }}>{host ? 'End' : 'Leave'}</Tool>
      </footer>}
      {transcriptSetup && moderator && !transcription && <TranscriptionSetup {...{api,m,session,members}} close={()=>setTranscriptSetup(false)}/>}
      {roster && <Participants {...{m,me,members,active,moderator}} close={() => setRoster(false)}
        invite={target => command('invite',{target})} actions={openActions}/>}
      {menu && active.some(x => x.uid === menu.target && x.session === menu.session) && <ParticipantMenu
        {...{menu,m,host,moderator,moderate}} person={members.find(p => p.id === menu.target)}
        row={active.find(x => x.uid === menu.target)} level={levels[menu.target] ?? peerVolume(me.id,menu.target)}
        setLevel={value => volumeFor(menu.target,value)} close={() => setMenu(null)}/>}
      {requests.length > 0 && <Modal title={requests[0].action === 'unmute' ? 'Unmute your microphone?' : requests[0].action === 'requestVideoOff' ? 'Turn off your camera?' : 'Turn on your camera?'}
        subtitle={peerName(requests[0].by) + ' asked you in this meeting.'} onClose={() => setRequests(old => old.slice(1))}>
        <ErrorText error={job.error}/><footer><Btn onClick={() => setRequests(old => old.slice(1))}>{requests[0].action === 'requestVideoOff' ? 'Keep on' : 'Keep off'}</Btn>
        <Btn kind="primary" disabled={job.busy || (requests[0].action === 'videoOn' && visual.source === 'screen')} onClick={() => job.run(async () => {
          if (requests[0].action === 'unmute' && facts.current.muted) await toggleMic();
          if (requests[0].action === 'videoOn' && !facts.current.camera) await video.current.camera();
          if (requests[0].action === 'requestVideoOff') await video.current.stopCamera();
          setRequests(old => old.slice(1));
        })}>{requests[0].action === 'unmute' ? 'Unmute' : requests[0].action === 'requestVideoOff' ? 'Turn off video' : 'Turn on video'}</Btn></footer></Modal>}
      {boardPicker && <PresentWhiteboard {...{api,me,command}} close={()=>chooseBoard(false)}/>}
      {confirmClose && <Modal title={confirmClose === 'end' ? 'End meeting for everyone?' : 'Leave this meeting?'}
        onClose={() => !job.busy && setConfirmClose('')}>
        <div className="form-body"><p>{confirmClose === 'end' ? 'The meeting will end for every participant and this window will close.' : 'Your camera, microphone and screen sharing will stop, and this window will close.'}</p><ErrorText error={job.error}/></div>
        <footer>{host && confirmClose === 'end' && <Btn disabled={job.busy} onClick={() => setConfirmClose('leave')}>Leave without ending</Btn>}
        <Btn autoFocus disabled={job.busy} onClick={() => setConfirmClose('')}>Stay in meeting</Btn>
        <Btn kind="danger" disabled={job.busy} onClick={() => job.run(finish)}>{confirmClose === 'end' ? 'End meeting and close' : 'Leave and close'}</Btn></footer>
      </Modal>}
    </div>,
    document.body,
  );
}
