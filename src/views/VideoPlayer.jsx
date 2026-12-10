import React, { useEffect, useRef, useState } from 'react';
import { CirclePlay } from 'lucide-react';
import { Btn, ErrorText } from '../ui.jsx';

export default function VideoPlayer({ api, file, opened = false }) {
  const [attempt, setAttempt] = useState(opened ? 1 : 0);
  const [source, setSource] = useState(null), [error, setError] = useState('');
  const position = useRef(0), playing = useRef(true);
  useEffect(() => {
    if (!attempt) return;
    const abort = new AbortController();
    setSource(null);
    setError('');
    api.videoSource(file.id, abort.signal).then(value => {
      if (!abort.signal.aborted) setSource(value);
    }).catch(e => { if (!abort.signal.aborted) setError(e.message); });
    return () => abort.abort();
  }, [api, file.id, attempt]);
  if (error) return <div className="video-prompt"><ErrorText error={error}/>
    <Btn icon={CirclePlay} onClick={() => setAttempt(n => n + 1)}>Retry playback</Btn></div>;
  if (!source) return <div className="video-prompt">{attempt ? <span role="status">Opening video…</span> :
    <button type="button" aria-label={'Play ' + file.name} onClick={() => setAttempt(1)}>
      <CirclePlay size={36} strokeWidth={1.5}/>Play video
    </button>}</div>;
  return <video controls playsInline autoPlay={playing.current} preload="metadata" aria-label={file.name}
    src={source.url} onLoadedMetadata={e => { if (position.current) e.currentTarget.currentTime = position.current; }}
    onTimeUpdate={e => { if (e.currentTarget.readyState) position.current = e.currentTarget.currentTime; }}
    onPlaying={() => { playing.current = true; }} onPause={e => { if (!e.currentTarget.error) playing.current = false; }}
    onError={e => {
      if (Date.now() >= source.expires) setAttempt(n => n + 1);
      else setError(e.currentTarget.error?.code === 4 ? 'This device cannot play this video format.' : 'Video playback was interrupted.');
    }}/>;
}
