import React, { useEffect, useRef, useState } from 'react';
import { MonitorUp } from 'lucide-react';
import { Btn, Check, ErrorText, Modal, useJob } from '../ui.jsx';

export default function SharePreview({ present, close }) {
  const [stream, setStream] = useState(null), [sound, setSound] = useState(false);
  const owned = useRef(null), player = useRef(null), live = useRef(true), job = useJob();
  const release = s => s?.getTracks().forEach(t => t.stop());
  useEffect(() => { live.current = true; return () => { live.current = false; release(owned.current); }; }, []);
  useEffect(() => { if (player.current) player.current.srcObject = stream; }, [stream]);
  async function choose(withSound) {
    let next;
    try { next = await navigator.mediaDevices.getDisplayMedia({ video:true, audio:withSound?{restrictOwnAudio:true}:false, systemAudio:withSound ? 'include' : 'exclude' }); }
    catch (e) { if (e.name === 'NotAllowedError' || e.name === 'AbortError') return; throw e; }
    if (!live.current) { release(next); return; }
    release(owned.current); owned.current = next; setStream(next);
    setSound(withSound && next.getAudioTracks().length > 0);
    next.getVideoTracks()[0].onended = () => {
      if (owned.current === next) { owned.current = null; release(next); setStream(null); }
    };
  }
  return <Modal title="Share your screen" onClose={() => !job.busy && close()}>
    <div className="form-body">
      <div className="screen-preview">{stream ? <video muted autoPlay playsInline ref={player}/> : <MonitorUp size={48}/>}</div>
      {stream && <small>{stream.getVideoTracks()[0].label}</small>}
      <Check checked={sound} disabled={job.busy} onChange={e => {
        const enabled = e.target.checked;
        if (enabled && stream && !stream.getAudioTracks().length) job.run(() => choose(true));
        else setSound(enabled);
      }}>Share sound</Check>
      <small>Choose a source with audio in the picker. While you share sound, Monexus mutes call playback on your device to prevent echo.</small>
      <ErrorText error={job.error}/>
    </div>
    <footer><Btn disabled={job.busy} onClick={close}>Cancel</Btn>
      <Btn kind={stream ? '' : 'primary'} disabled={job.busy} onClick={() => job.run(() => choose(sound))}>{stream ? 'Change source' : 'Choose a screen or window'}</Btn>
      {stream && <Btn kind="primary" disabled={job.busy} onClick={() => job.run(async () => {
        const chosen = owned.current;
        if (!chosen || chosen.getVideoTracks()[0].readyState !== 'live') return;
        chosen.getVideoTracks()[0].onended = null;
        if (!sound) chosen.getAudioTracks().forEach(t => { chosen.removeTrack(t); t.stop(); });
        owned.current = null; setStream(null);
        await present(chosen); close();
      })}>Start sharing</Btn>}
    </footer></Modal>;
}
