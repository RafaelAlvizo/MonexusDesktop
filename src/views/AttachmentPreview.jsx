import React, { useEffect, useRef, useState } from 'react';
import FileViewer from './FileViewer.jsx';
import VideoPlayer from './VideoPlayer.jsx';
import { Download, FileText } from 'lucide-react';
import { Btn, ErrorText, saveFile, useJob } from '../ui.jsx';
import { attachmentType } from '../attachmentTypes.mjs';

export function MediaPlaceholder() {
  return <span className="chat-media-loading" role="status" aria-label="Loading attachment">
    <span aria-hidden="true"/><small>Loading…</small></span>;
}

export default function AttachmentPreview({ api, file }) {
  const type = attachmentType(file);
  const streamVideo = type.kind === 'video' && !!api.videoSource;
  const media = !streamVideo && ['image', 'audio', 'video'].includes(type.kind);
  const large = file.size > 64 * 1024 * 1024;
  const [requested, request] = useState(false);
  const [open, setOpen] = useState(false), [visible, setVisible] = useState(false);
  const [blob, setBlob] = useState(null), [url, setUrl] = useState('');
  const [error, setError] = useState(''), [attempt, retry] = useState(0);
  const ref = useRef(null), job = useJob();
  useEffect(() => {
    if (!media) return;
    const observer = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) { setVisible(true); observer.disconnect(); }
    }, { rootMargin: '400px' });
    observer.observe(ref.current);
    return () => observer.disconnect();
  }, [media]);
  const load = media && visible && (!large || requested);
  useEffect(() => {
    if (!load) return;
    const abort = new AbortController();
    let objectUrl;
    setBlob(null); setUrl(''); setError('');
    api.fileBlob(file.id, abort.signal).then(data => {
      if (abort.signal.aborted) return;
      setBlob(data);
      if (media) {
        objectUrl = URL.createObjectURL(data.slice(0, data.size, type.mime));
        setUrl(objectUrl);
      }
    }).catch(e => { if (!abort.signal.aborted) setError(e.message); });
    return () => { abort.abort(); setBlob(null); if (objectUrl) URL.revokeObjectURL(objectUrl); };
  }, [api, file.id, load, type.mime, media, attempt]);
  const failure = error && <div><ErrorText error={error}/><Btn onClick={() => retry(n => n + 1)}>Retry preview</Btn></div>;
  const download = <Btn icon={Download} disabled={job.busy} onClick={() => job.run(() => saveFile(api, file.id, file.name))}>Download</Btn>;
  return <div ref={ref} className="attachment-preview">
    {streamVideo ? <figure>
      {!open && <VideoPlayer key={file.id} api={api} file={file}/>}
      <figcaption><button type="button" onClick={() => setOpen(true)}>{file.name}</button></figcaption>
    </figure> : media ? <figure>
      {url && (type.kind === 'image' ?
        <button className="attachment-image" aria-label={'Enlarge ' + file.name} onClick={() => setOpen(true)}>
          <img src={url} alt={file.name} onError={() => setError('This image could not be displayed.')}/>
        </button> : type.kind === 'video' ?
        <video controls playsInline preload="metadata" src={url} aria-label={file.name} onError={() => setError('This video format cannot be played in this browser.')}/> :
        <audio controls preload="metadata" src={url} aria-label={file.name} onError={() => setError('This audio format cannot be played in this browser.')}/>)}
      {large && !requested ? <Btn onClick={() => request(true)}>Load {type.kind} preview</Btn> :
        !url && !error && <MediaPlaceholder/>}
      <figcaption><button type="button" onClick={()=>setOpen(true)}>{file.name}</button></figcaption>{failure}
      {error && <><Btn onClick={()=>setOpen(true)}>Open file</Btn>{download}</>}
    </figure> : <button className="attachment-document" onClick={() => setOpen(true)}>
      <FileText size={20}/><span><strong>{file.name}</strong><small>Preview document</small></span>
    </button>}
    {open && <FileViewer api={api} file={file} blob={blob} close={()=>setOpen(false)}/>}
  </div>;
}
