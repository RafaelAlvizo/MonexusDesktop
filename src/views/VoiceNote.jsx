import React, { useEffect, useRef, useState } from 'react';
import { Mic, Square, X } from 'lucide-react';
import { Btn, IconButton } from '../ui.jsx';
import { capturePreferredDevice, meetingPreference } from '../meetingPreferences.mjs';

const formats = [
  ['audio/webm;codecs=opus', 'webm'],
  ['audio/ogg;codecs=opus', 'ogg'],
  ['audio/mp4', 'm4a'],
];
const limit = 300;
const secondsPart = seconds => String(seconds % 60).padStart(2, '0');

// Each recording owns its permission request, tracks and callbacks. Discarding
// a draft must also invalidate a permission prompt that hasn't resolved yet.
export default function VoiceNote({ uid, busy, setBusy, attach, fail }) {
  const current = useRef(null);
  const [seconds, setSeconds] = useState(null);
  function release(take) {
    clearInterval(take.timer);
    take.stream?.getTracks().forEach(track => track.stop());
  }
  function discard() {
    const take = current.current;
    if (!take) return;
    current.current = null;
    if (take.recorder?.state === 'recording') take.recorder.stop();
    release(take);
  }
  useEffect(() => () => { discard(); setBusy(false); }, [setBusy]);
  function cancel() {
    discard();
    setBusy(false);
    setSeconds(null);
  }
  function stop() {
    const take = current.current;
    if (take?.recorder?.state !== 'recording') return;
    take.recorder.stop();
    release(take);
  }
  async function start() {
    if (current.current) return;
    const format = window.MediaRecorder && formats.find(([mime]) => MediaRecorder.isTypeSupported(mime));
    if (!format || !navigator.mediaDevices?.getUserMedia) {
      fail('Voice recording is unavailable on this device. You can attach an audio file instead.');
      return;
    }
    const [mimeType, extension] = format;
    const take = {};
    current.current = take;
    setBusy(true);
    fail('');
    const error = message => {
      if (current.current === take) { cancel(); fail(message); }
    };
    try {
      take.stream = await capturePreferredDevice(meetingPreference(uid, 'mic', ''), deviceId =>
        navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true,
          noiseSuppression: true, ...(deviceId && { deviceId: { exact: deviceId } }) } }));
      if (current.current !== take) { release(take); return; }
      const recorder = take.recorder = new MediaRecorder(take.stream, { mimeType, audioBitsPerSecond: 48000 });
      const chunks = [];
      recorder.ondataavailable = event => { if (event.data.size) chunks.push(event.data); };
      recorder.onerror = () => error('Recording stopped unexpectedly. Please try again.');
      recorder.onstop = () => {
        if (current.current !== take) return;
        const length = Math.floor((performance.now() - take.started) / 1000);
        if (!chunks.length || !length) { error('Record for at least a second and try again.'); return; }
        const name = 'Voice note ' + Math.floor(length / 60) + 'm ' + secondsPart(length) + 's.' + extension;
        cancel();
        attach(new File(chunks, name, { type: mimeType.split(';')[0] }));
      };
      recorder.start();
      take.started = performance.now();
      setSeconds(0);
      take.timer = setInterval(() => {
        const elapsed = Math.floor((performance.now() - take.started) / 1000);
        setSeconds(elapsed);
        if (elapsed >= limit) stop();
      }, 250);
    } catch (e) {
      error(e.name === 'NotAllowedError' ? 'Allow microphone access to record a voice note.' :
        'Could not record a voice note. Check your microphone and try again.');
    }
  }
  return busy ? <div className="voice-recording">
    {seconds === null ? <span role="status">Waiting for microphone…</span> : <>
      <span role="timer" aria-label="Recording time">{Math.floor(seconds / 60)}:{secondsPart(seconds)} / 5:00</span>
      <Btn icon={Square} onClick={stop} aria-label="Stop recording">Stop</Btn>
    </>}
    <IconButton icon={X} label="Cancel voice note" onClick={cancel}/>
  </div> : <Btn icon={Mic} onClick={start} aria-label="Record voice note">Voice note</Btn>;
}
