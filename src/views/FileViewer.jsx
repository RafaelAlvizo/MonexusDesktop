import React, { lazy, Suspense, useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Download, File, FolderClosed, Share2, ZoomIn, ZoomOut } from 'lucide-react';
import { Btn, ErrorText, Modal, saveBlob, saveFile, useJob } from '../ui.jsx';
import { attachmentType, identifyPreview } from '../attachmentTypes.mjs';
import VideoPlayer from './VideoPlayer.jsx';
const DocumentContents = lazy(() => import('./DocumentContents.jsx'));

function ByteContents({ blob }) {
  const [page, setPage] = useState(0),
    [text, setText] = useState(''),
    [error, fail] = useState('');
  const size = 512,
    pages = Math.max(1, Math.ceil(blob.size / size));
  useEffect(() => {
    let live = true;
    blob
      .slice(page * size, (page + 1) * size)
      .arrayBuffer()
      .then(
        (buffer) => {
          const bytes = new Uint8Array(buffer),
            rows = [];
          for (let i = 0; i < bytes.length; i += 16) {
            const row = bytes.slice(i, i + 16);
            rows.push(
              (page * size + i).toString(16).padStart(8, '0') +
                '  ' +
                [...row]
                  .map((b) => b.toString(16).padStart(2, '0'))
                  .join(' ')
                  .padEnd(47) +
                '  ' +
                [...row].map((b) => (b >= 32 && b < 127 ? String.fromCharCode(b) : '.')).join(''),
            );
          }
          if (live) setText(rows.join('\n') || 'Empty file');
        },
        (e) => {
          if (live) fail(e.message);
        },
      );
    return () => {
      live = false;
    };
  }, [blob, page]);
  return (
    <div className="file-bytes">
      <h3>File contents</h3>
      <small>Hexadecimal and text · {blob.size.toLocaleString()} bytes</small>
      <pre>{text}</pre>
      <ErrorText error={error} />
      {pages > 1 && (
        <div className="reader-pages">
          <Btn disabled={!page} onClick={() => setPage((p) => p - 1)}>
            Previous
          </Btn>
          <span>
            {page + 1} / {pages}
          </span>
          <Btn disabled={page + 1 >= pages} onClick={() => setPage((p) => p + 1)}>
            Next
          </Btn>
        </div>
      )}
    </div>
  );
}
function Archive({ blob, inspect }) {
  const [index, setIndex] = useState(null),
    [child, setChild] = useState(null),
    [error, fail] = useState(''),
    job = useJob();
  useEffect(() => {
    let live = true;
    (async () => {
      const { unzipSync } = await import('fflate'),
        data = new Uint8Array(await blob.arrayBuffer()),
        files = [];
      unzipSync(data, {
        filter(entry) {
          if (!entry.name.endsWith('/')) files.push({ name: entry.name, size: entry.originalSize });
          return false;
        },
      });
      if (live) setIndex({ data, files, unzipSync });
    })().catch((e) => {
      if (live) fail(e.message);
    });
    return () => {
      live = false;
    };
  }, [blob]);
  function open(file) {
    if (file.size > 128 * 1024 * 1024)
      throw Error('This archive entry exceeds the 128 MB extraction limit.');
    const result = index.unzipSync(index.data, {
      filter: (e) => e.name === file.name && e.originalSize === file.size,
    });
    setChild({
      name: file.name.split('/').at(-1),
      size: file.size,
      blob: new Blob([result[file.name]]),
    });
  }
  return (
    <div className="file-archive">
      <ErrorText error={error || job.error} />
      {error && <Btn onClick={inspect}>Inspect file contents</Btn>}
      {!index && !error && <p role="status">Reading archive…</p>}
      {index && (
        <>
          <h3>
            <FolderClosed size={18} /> {index.files.length} files
          </h3>
          {index.files.map((f, i) => (
            <button key={i} type="button" onClick={() => job.run(() => open(f))}>
              <File size={17} />
              <span>{f.name}</span>
              <small>{f.size.toLocaleString()} bytes</small>
            </button>
          ))}
        </>
      )}
      {child && <FileViewer file={child} blob={child.blob} close={() => setChild(null)} />}
    </div>
  );
}
function imagePreview(blob, mime, signal) {
  if (
    ![
      'image/tiff',
      'image/heic',
      'image/heif',
      'image/heic-sequence',
      'image/heif-sequence',
    ].includes(mime)
  )
    return blob;
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('../imageDecoder.worker.mjs', import.meta.url), {
      type: 'module',
    });
    function finish(value, error) {
      signal.removeEventListener('abort', abort);
      worker.terminate();
      if (error) reject(error);
      else resolve(value);
    }
    const abort = () => finish(null, new DOMException('Closed', 'AbortError'));
    signal.addEventListener('abort', abort, { once: true });
    worker.onmessage = ({ data }) => finish(data.blob, data.error && Error(data.error));
    worker.onerror = () => finish(null, Error('This image could not be decoded.'));
    worker.postMessage({ blob, mime });
  });
}
export default function FileViewer({
  api,
  file,
  blob: provided,
  read = api?.fileBlob,
  onShare,
  onDownload,
  close,
}) {
  const [asset, setAsset] = useState(null),
    [error, fail] = useState(''),
    [attempt, retry] = useState(0),
    [raw, showRaw] = useState(false);
  const [zoom, setZoom] = useState(0),
    [pageTools, setPageTools] = useState(null),
    job = useJob();
  const stage = useRef(null), displayedImage = useRef(null), wheelAnchor = useRef(null),
    fitWidth = useRef(0);
  const streamVideo = !provided && !!api?.videoSource && read === api.fileBlob && attachmentType(file).kind === 'video';
  function changeZoom(step) {
    if (!displayedImage.current?.naturalWidth) return;
    if (!zoom) fitWidth.current = displayedImage.current.getBoundingClientRect().width;
    setZoom(current => Math.max(25, Math.min(300, (current || 100) + step)));
  }
  const wheelZoom = useEffectEvent(event => {
    const img = displayedImage.current;
    if (!img?.naturalWidth || !event.deltaY) return;
    event.preventDefault();
    if ((zoom === 300 && event.deltaY < 0) || (zoom === 25 && event.deltaY > 0)) return;
    const bounds = img.getBoundingClientRect();
    const { clientX, clientY } = event;
    wheelAnchor.current = {
      clientX, clientY,
      x: (clientX - bounds.left) / bounds.width,
      y: (clientY - bounds.top) / bounds.height,
    };
    changeZoom(event.deltaY < 0 ? 25 : -25);
  });
  useEffect(() => {
    const el = stage.current;
    if (asset?.type.kind !== 'image' || raw || !asset.url) return;
    const onWheel = event => wheelZoom(event);
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [asset, raw]);
  useLayoutEffect(() => {
    const anchor = wheelAnchor.current;
    wheelAnchor.current = null;
    if (!anchor || !displayedImage.current) return;
    const bounds = displayedImage.current.getBoundingClientRect();
    stage.current.scrollBy(bounds.left + anchor.x * bounds.width - anchor.clientX,
      bounds.top + anchor.y * bounds.height - anchor.clientY);
  }, [zoom]);
  useEffect(() => {
    const abort = new AbortController();
    let url;
    setAsset(null);
    fail('');
    showRaw(false);
    setZoom(0);
    if (streamVideo) return;
    (async () => {
      const data = provided || (await read(file.id, abort.signal)),
        type = await identifyPreview(file, data);
      if (abort.signal.aborted) return;
      if (['image', 'audio', 'video'].includes(type.kind)) {
        let media = data.slice(0, data.size, type.mime);
        if (type.kind === 'image') {
          try {
            media = await imagePreview(media, type.mime, abort.signal);
          } catch (e) {
            if (abort.signal.aborted) return;
            setAsset({ data, type });
            fail(e.message);
            return;
          }
        }
        if (abort.signal.aborted) return;
        url = URL.createObjectURL(media);
      }
      setAsset({ data, type, url });
    })().catch((e) => {
      if (!abort.signal.aborted) fail(e.message);
    });
    return () => {
      abort.abort();
      if (url) URL.revokeObjectURL(url);
    };
  }, [read, provided, file.id, file.name, file.mime, attempt, streamVideo]);
  const kind = streamVideo ? 'video' : asset?.type.kind,
    mediaError = () =>
      fail(
        'This device could not decode the ' + kind + '. You can inspect its file contents below.',
      );
  return createPortal(
    <Modal wide className="file-viewer" title={file.name} onClose={close}>
      <div ref={stage} className={'viewer-stage viewer-' + (raw ? 'bytes' : kind || 'loading')}>
        {error && (
          <div className="preview-error">
            <ErrorText error={error} />
            <Btn onClick={() => retry((v) => v + 1)}>Retry preview</Btn>
            {asset && !raw && (
              <Btn
                onClick={() => {
                  showRaw(true);
                  fail('');
                }}
              >
                Inspect file contents
              </Btn>
            )}
          </div>
        )}
        {streamVideo && <VideoPlayer key={file.id} api={api} file={file} opened/>}
        {!streamVideo && !asset && !error && <p role="status">Opening file…</p>}
        {!streamVideo && asset &&
          (raw || kind === 'other' ? (
            <ByteContents blob={asset.data} />
          ) : kind === 'image' ? (
            asset.url && (
              <img
                ref={displayedImage}
                className={'viewer-image' + (zoom ? ' zoomed' : '')}
                style={zoom ? { width: (fitWidth.current * zoom) / 100 } : undefined}
                src={asset.url}
                alt={file.name}
                onError={mediaError}
              />
            )
          ) : kind === 'audio' ? (
            <audio
              controls
              preload="metadata"
              src={asset.url}
              aria-label={file.name}
              onError={mediaError}
            />
          ) : kind === 'video' ? (
            <video
              controls
              playsInline
              preload="metadata"
              src={asset.url}
              aria-label={file.name}
              onError={mediaError}
            />
          ) : kind === 'archive' ? (
            <Archive blob={asset.data} inspect={() => showRaw(true)} />
          ) : (
            <Suspense fallback={<p role="status">Opening document…</p>}>
              <DocumentContents
                blob={asset.data}
                type={asset.type}
                toolbar={pageTools}
                inspect={() => showRaw(true)}
              />
            </Suspense>
          ))}
      </div>
      <footer className="viewer-toolbar" aria-label="File actions">
        <div ref={setPageTools} className="viewer-navigation" />
        {kind === 'image' && !raw && (
          <div className="viewer-zoom">
            <button
              type="button"
              aria-label="Zoom out"
              disabled={zoom === 25}
              onClick={() => changeZoom(-25)}
            >
              <ZoomOut size={16} />
            </button>
            <button type="button" title="Fit image to window" onClick={() => setZoom(0)}>
              {zoom ? zoom + '%' : 'Fit'}
            </button>
            <button
              type="button"
              aria-label="Zoom in"
              disabled={zoom >= 300}
              onClick={() => changeZoom(25)}
            >
              <ZoomIn size={16} />
            </button>
          </div>
        )}
        <ErrorText error={job.error} />
        <div className="viewer-actions">
          {onShare && (
            <Btn icon={Share2} onClick={onShare}>
              Share
            </Btn>
          )}
          <Btn
            icon={Download}
            disabled={job.busy || (!api && !asset)}
            onClick={() =>
              job.run(() =>
                onDownload
                  ? onDownload()
                  : provided
                    ? saveBlob(provided, file.name)
                    : saveFile(api, file.id, file.name),
              )
            }
          >
            Download
          </Btn>
        </div>
      </footer>
    </Modal>,
    document.body,
  );
}
