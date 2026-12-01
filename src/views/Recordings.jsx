import React, { useCallback, useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import FileViewer from './FileViewer.jsx';
import { Download, Mic } from 'lucide-react';
import { Btn, ErrorText, Modal, useJob } from '../ui.jsx';
import {
  recordingBlob,
  watchRecordings,
  unsavedRecordings,
  recordingDestination,
  saveRecording,
  discardRecording,
} from '../callRecording.mjs';

export default function Recordings({ uid, slot, offerPrompts }) {
  const [items, setItems] = useState([]),
    [prompt, setPrompt] = useState(null),
    [discard, setDiscard] = useState(null);
  const [preview, setPreview] = useState(null);
  const readAudio = useCallback((_, signal) => recordingBlob(preview, signal), [preview]);
  const [error, fail] = useState(''),
    job = useJob();
  useEffect(() => {
    let live = true,
      sequence = 0;
    async function refresh(offer = false) {
      const token = ++sequence;
      try {
        const records = await unsavedRecordings(uid);
        if (!live || token !== sequence) return;
        setItems(records);
        fail('');
        setPrompt((p) =>
          offerPrompts && offer && records.length
            ? records[0]
            : records.find((r) => r.id === p?.id) || null,
        );
      } catch (e) {
        if (live) fail(e.message);
      }
    }
    const focus = () => refresh();
    refresh();
    const off = watchRecordings(uid, refresh);
    window.addEventListener('focus', focus);
    return () => {
      live = false;
      off();
      window.removeEventListener('focus', focus);
    };
  }, [uid, offerPrompts]);
  function save(record) {
    return job.run(async () => {
      await saveRecording(record, recordingDestination(record.name));
      setPrompt(null);
    });
  }
  return (
    <>
      {slot &&
        (items.length > 0 || error) &&
        createPortal(
          <section className="agenda-panel recording-shelf">
            <h2>
              <Mic size={17} /> Unsaved recordings
            </h2>
            {items.map((record) => (
              <article className="agenda-item" key={record.id}>
                <div>
                  <strong>{record.title}</strong>
                  <small>{new Date(record.created).toLocaleString()} · WebM audio</small>
                </div>
                <Btn disabled={job.busy} onClick={() => setPreview(record)}>
                  Play audio
                </Btn>
                <Btn disabled={job.busy} onClick={() => setDiscard(record)}>
                  Discard
                </Btn>
                <Btn icon={Download} disabled={job.busy} onClick={() => save(record)}>
                  Save audio…
                </Btn>
              </article>
            ))}
            <ErrorText error={error || job.error} />
          </section>,
          slot,
        )}
      {preview && (
        <FileViewer
          file={{ id: preview.id, name: preview.name, mime: 'audio/webm' }}
          read={readAudio}
          close={() => setPreview(null)}
          onDownload={async () => {
            if (await saveRecording(preview, recordingDestination(preview.name))) setPreview(null);
          }}
        />
      )}
      {prompt &&
        createPortal(
          <Modal title="Save meeting recording" onClose={() => setPrompt(null)}>
            <div className="form-body">
              <p>
                {prompt.title} has finished recording. Choose where to save the audio, or find it
                later in Meetings → Unsaved recordings.
              </p>
              <ErrorText error={job.error} />
            </div>
            <footer>
              <Btn onClick={() => setPrompt(null)}>Later</Btn>
              <Btn kind="primary" disabled={job.busy} onClick={() => save(prompt)}>
                Save audio…
              </Btn>
            </footer>
          </Modal>,
          document.body,
        )}
      {discard && (
        <Modal title="Discard recording?" onClose={() => setDiscard(null)}>
          <div className="form-body">
            <p>Delete the unsaved audio for {discard.title} from this device?</p>
            <ErrorText error={job.error} />
          </div>
          <footer>
            <Btn onClick={() => setDiscard(null)}>Cancel</Btn>
            <Btn
              kind="danger"
              onClick={() =>
                job.run(async () => {
                  await discardRecording(discard);
                  setDiscard(null);
                })
              }
            >
              Discard recording
            </Btn>
          </footer>
        </Modal>
      )}
    </>
  );
}
