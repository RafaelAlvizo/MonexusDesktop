import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { quickMenu } from '../Navigation.jsx';
import { ConfirmRemoval } from './Brainstorm.jsx';
import { Captions, Download, FileText, MoreHorizontal } from 'lucide-react';
import { Btn, IconButton, ErrorText, Label, Modal, saveBlob, useJob } from '../ui.jsx';
import { isAdmin, newId } from '../../functions/core/model.mjs';
import { liveSpeech } from '../liveSpeech.mjs';
import { transcriptFile } from '../transcriptFile.mjs';
import { PeoplePicker } from './Sharing.jsx';

export function useMeetingSpeech({
  api,
  room,
  session,
  uid,
  run,
  context,
  track,
  remote,
  active,
  report,
}) {
  const fallback = useRef(null);
  const captures = useRef(new Map()),
    draining = useRef(new Set()),
    notify = useRef(report),
    halted = useRef(false);
  notify.current = report;
  function retire(key) {
    const entry = captures.current.get(key);
    if (!entry) return;
    captures.current.delete(key);
    const done = entry.speech.stop();
    draining.current.add(done);
    done.finally(() => draining.current.delete(done));
  }
  function drain() {
    halted.current = true;
    for (const key of [...captures.current.keys()]) retire(key);
    return Promise.all([...draining.current]);
  }
  useEffect(() => {
    halted.current = false;
    fallback.current = null;
    return () => {
      drain();
    };
  }, [api, room, session, run?.id]);
  const relayPresent = active.some((p) => p.uid === run?.relay && p.session === run?.relaySession);
  const needsRelay = !!run && !relayPresent && (run.multiTrack || active.some((p) => !p.speechClient));
  const candidate =
    needsRelay &&
    active
      .filter((p) => p.speechClient)
      .sort((a,b) => Number(!!b.speechRelay) - Number(!!a.speechRelay) || a.uid.localeCompare(b.uid))[0]?.uid;
  useEffect(() => {
    if (candidate !== uid) return;
    let cancelled = false,
      timer;
    function claim() {
      api.command('transcript.relay', { room, session, run: run.id }).catch((error) => {
        if (
          !cancelled &&
          /unavailable|deadline-exceeded|network|internal/i.test(error.code || error.message)
        )
          timer = setTimeout(claim, 3000);
      });
    }
    claim();
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [api, room, session, run?.id, run?.relaySession, candidate, uid]);
  useEffect(() => {
    const wanted = new Map();
    const relay = run?.relay === uid && run.relaySession === session;
    // If the relay cannot keep up, let participants process their own microphones.
    function onFailure(message) {
      notify.current(message);
      if (!relay || !run.multiTrack || fallback.current === run.id) return;
      fallback.current = run.id;
      api.command('transcript.relay', {room, session, run:run.id, local:true}).catch(() => {
        fallback.current = null;
      });
    }
    if (run && context && !halted.current) {
      const self = active.find(p => p.uid === uid);
      // Presenters keep their own microphone separate from shared system sound.
      if (relay || !relayPresent || !run.multiTrack || !self?.speechRelay || self.sharing) {
        if (track || captures.current.has(uid)) wanted.set(uid, track);
      }
      if (relay) {
        for (const peer of active) {
          if (peer.uid === uid || (peer.speechClient && !(run.multiTrack && peer.speechRelay && !peer.sharing))) continue;
          const audio = remote[peer.uid]?.getAudioTracks()[0];
          if (!peer.muted && audio?.readyState === 'live') wanted.set(peer.uid, audio);
          else if (captures.current.has(peer.uid)) wanted.set(peer.uid, null);
        }
      }
    }
    for (const key of [...captures.current.keys()]) if (!wanted.has(key)) retire(key);
    for (const [key, audio] of wanted) {
      let entry = captures.current.get(key);
      if (!entry) {
        entry = {
          speech: liveSpeech(api, room, session, run, key, (message) => notify.current(message), onFailure),
        };
        captures.current.set(key, entry);
      }
      if (entry.context !== context || entry.track !== audio) {
        entry.speech.attach(context, audio);
        entry.context = context;
        entry.track = audio;
      }
    }
  });
  return drain;
}

export function TranscriptionSetup({ api, m, session, members, close }) {
  const [audience, setAudience] = useState('everyone'),
    [selected, select] = useState([]),
    [language, setLanguage] = useState('auto');
  const [run] = useState(() => newId('transcript')),
    job = useJob();
  const invitees = members.filter(
    (p) => p.active && m.invited.includes(p.id) && !m.removed?.includes(p.id),
  );
  return (
    <Modal title="Start transcription" onClose={close}>
      <div className="form-body stack">
        <Label name="Who will get this transcription file?">
          <select value={audience} onChange={(e) => setAudience(e.target.value)}>
            <option value="everyone">Everyone invited to the meeting</option>
            <option value="leaders">Host, co-hosts and workspace admins</option>
            <option value="selected">Selected people</option>
          </select>
        </Label>
        {audience === 'selected' && (
          <PeoplePicker label="File recipients" options={invitees} value={selected} change={select} />
        )}
        <Label name="Spoken language">
          <select value={language} onChange={(e) => setLanguage(e.target.value)}>
            <option value="auto">Auto · English or Spanish</option>
            <option value="english">English</option>
            <option value="spanish">Spanish</option>
          </select>
        </Label>
        <small>
          Choose one language for a single-language call. Auto checks each phrase. Unclear speech appears as (inaudible). Everyone in the call can see live captions. Selected recipients can download the text file in
          Meetings → Transcriptions.
        </small>
        <ErrorText error={job.error} />
      </div>
      <footer>
        <Btn onClick={close}>Cancel</Btn>
        <Btn
          kind="primary"
          icon={Captions}
          disabled={job.busy || (audience === 'selected' && !selected.length)}
          onClick={() =>
            job.run(async () => {
              await api.command('transcript.start', {
                room: m.id,
                session,
                run,
                audience,
                selected,
                language,
              });
              close();
            })
          }
        >
          Start transcription
        </Btn>
      </footer>
    </Modal>
  );
}

function mergeCaptions(previous, lines) {
  const byId = new Map([...previous, ...lines].map((line) => [line.id, line]));
  return [...byId.values()].sort((a, b) => a.at - b.at || a.id.localeCompare(b.id));
}
function TranscriptHistory({ api, run, latest, hasEarlier, close }) {
  const [history, setHistory] = useState([]);
  const [older, setOlder] = useState(null),
    [more, setMore] = useState(hasEarlier);
  const firstSeen = useRef(null),
    scroller = useRef(null),
    follow = useRef(true),
    anchor = useRef(null),
    job = useJob();
  useEffect(() => {
    if (!latest.length) return;
    firstSeen.current ||= latest[0];
    setHistory((previous) => mergeCaptions(previous, latest));
  }, [latest]);
  useLayoutEffect(() => {
    const box = scroller.current;
    if (!box) return;
    if (anchor.current !== null) {
      box.scrollTop += box.scrollHeight - anchor.current;
      anchor.current = null;
    } else if (follow.current) box.scrollTop = box.scrollHeight;
  }, [history]);
  async function earlier() {
    const page = await api.earlierTranscriptLines(run.id, older || firstSeen.current);
    if (!scroller.current) return;
    anchor.current = scroller.current.scrollHeight;
    setOlder(page.first);
    setMore(page.more);
    setHistory((previous) => mergeCaptions(previous, page.lines));
  }
  return (
    <Modal title="Live transcript" onClose={close}>
      <div
        className="form-body scroll transcript-history"
        ref={scroller}
        onScroll={(e) => {
          const box = e.currentTarget;
          follow.current = box.scrollHeight - box.scrollTop - box.clientHeight < 24;
        }}
      >
        {more && firstSeen.current && (
          <Btn disabled={job.busy} onClick={() => job.run(earlier)}>
            Load earlier captions
          </Btn>
        )}
        <ErrorText error={job.error} />
        {history.map((line) => (
          <p key={line.id}>
            <strong>{line.name}</strong> <time>{new Date(line.at).toLocaleTimeString()}</time>
            <br />
            {line.text}
          </p>
        ))}
        {!history.length && <p>Waiting for speech…</p>}
      </div>
    </Modal>
  );
}
export function LiveCaptions({ api, run }) {
  const [lines, setLines] = useState([]),
    [error, fail] = useState(''),
    [history, showHistory] = useState(false),
    [hasEarlier, setHasEarlier] = useState(false);
  useEffect(
    () =>
      api.watchTranscriptLines(
        run.id,
        (rows, more) => {
          setLines(rows);
          setHasEarlier(more);
        },
        (e) => fail(e.message),
      ),
    [api, run.id],
  );
  return (
    <section className="live-caption-bar" aria-label="Live transcription">
      <div className="caption-heading">
        <span>
          <Captions size={17} /> Live transcription
        </span>
        <button type="button" onClick={() => showHistory(true)}>
          View transcript
        </button>
      </div>
      <div role="log" aria-live="polite" aria-relevant="additions text">
        {lines.slice(-2).map((line) => (
          <p key={line.id}>
            <strong>{line.name}</strong> {line.text}
          </p>
        ))}
        {!lines.length && !error && <p>Waiting for speech…</p>}
      </div>
      <ErrorText error={error} />
      {history && (
        <TranscriptHistory
          api={api}
          run={run}
          latest={lines}
          hasEarlier={hasEarlier}
          close={() => showHistory(false)}
        />
      )}
    </section>
  );
}

async function readTranscript(api, run, signal,update) {
  // A speaker may still be finishing their last utterance when a moderator stops.
  // Only re-read pages that contained unfinished captions.
  const pages = [];
  let cursor = null;
  do {
    if (signal.aborted) return;
    const page = await api.command('transcript.file', { run: run.id, cursor });
    pages.push({ cursor, page });
    cursor = page.next;
  } while (cursor);
  const snapshot=()=>{
    const info=pages[0].page,lines=mergeCaptions([],pages.flatMap(p=>p.page.lines));
    return {info,lines,pending:pages.some(p=>p.page.pending)};
  };
  if(update && !signal.aborted)update(snapshot());
  while (pages.some((p) => p.page.pending)) {
    await new Promise((resolve) => setTimeout(resolve, 1900));
    if (signal.aborted) return;
    for (const part of pages)
      if (part.page.pending)
        part.page = await api.command('transcript.file', { run: run.id, cursor: part.cursor });
    if(update && !signal.aborted)update(snapshot());
  }
  if (signal.aborted) return;
  return snapshot();
}
function downloadFile({info,lines}) {
  const file=transcriptFile(info,lines);
  saveBlob(new Blob(['\uFEFF',file.body],{type:'text/plain;charset=utf-8'}),file.name);
}
function ArchivedTranscript({api,run,close}) {
  const [transcript,setTranscript]=useState(null),[error,fail]=useState(''),[attempt,retry]=useState(0);
  useEffect(()=>{
    const controller=new AbortController();
    fail('');
    readTranscript(api,run,controller.signal,setTranscript).catch(e=>{if(!controller.signal.aborted)fail(e.message);});
    return ()=>controller.abort();
  },[api,run.id,attempt]);
  return <Modal wide className="archive-reader" title={run.title} subtitle="Meeting transcript" onClose={close}>
    <div className="form-body scroll archive-lines"><ErrorText error={error}/>
      {error && <Btn onClick={()=>retry(n=>n+1)}>Retry</Btn>}
      {!transcript && !error && <p role="status">Opening transcript…</p>}
      {transcript && <>{transcript.lines.map(line=><article key={line.id}>
        <header><strong>{line.name}</strong><time dateTime={new Date(line.at).toISOString()}>{new Date(line.at).toLocaleTimeString()}</time></header>
        <p>{line.text}</p></article>)}
        {transcript.pending ? <p role="status">Finishing the last captions…</p> : !transcript.lines.length && <p>No speech was transcribed.</p>}</>}
    </div><footer><Btn icon={Download} disabled={!transcript || transcript.pending} onClick={()=>downloadFile(transcript)}>Download .txt</Btn></footer></Modal>;
}
export function TranscriptArchive({ api, me, now, rooms }) {
  const [target,setTarget]=useState(null);
  const menu=(e,run)=>quickMenu(e,[
    {label:'Open transcript',run:()=>open(run)},
    {label:'Download .txt',run:()=>job.run(()=>save(run))},
    (admin || run.startedBy===me.id || rooms.some(m=>m.id===run.room && m.host===me.id)) &&
      {label:'Delete transcription',run:()=>setTarget(run)}
  ]);
  const [runs, update] = useState(null),[reading,open]=useState(null),
    [error, fail] = useState(''),
    [saving, setSaving] = useState(''),
    job = useJob();
  const download = useRef(null),
    admin = isAdmin(me);
  useEffect(() => () => download.current?.abort(), [api]);
  async function save(run) {
    const controller = new AbortController();
    download.current = controller;
    setSaving(run.id);
    try {
      const transcript=await readTranscript(api,run,controller.signal);
      if(transcript && !controller.signal.aborted)downloadFile(transcript);
    } finally {
      if (!controller.signal.aborted) setSaving('');
    }
  }
  useEffect(() => api.watchTranscriptions(admin, update, (e) => fail(e.message)), [api, admin]);
  const files = (runs || []).filter((run) => {
    const end = run.stoppedAt ?? run.scheduledEnd;
    return end != null && end <= now;
  });
  return (
    <section className="agenda-panel transcript-archive" aria-label="Transcription files">
      <h2>Transcription files</h2>
      <ErrorText error={error || job.error} />
      {files.map((run) => (
        <article className="agenda-item" key={run.id} onContextMenu={e=>menu(e,run)}>
          <button type="button" className="transcript-open" onClick={()=>open(run)} aria-label={'Open transcript: '+run.title}><FileText size={18}/><span>
            <strong>{run.title}</strong><small>{new Date(run.startedAt).toLocaleString()} · View transcript</small></span></button>
          <Btn icon={Download} disabled={job.busy} onClick={() => job.run(() => save(run))}>
            {saving === run.id ? 'Preparing file…' : 'Download .txt'}
          </Btn>
          <IconButton label="Transcription actions" icon={MoreHorizontal} onClick={e=>menu(e,run)}/>
        </article>
      ))}
      {target && <ConfirmRemoval title="Delete transcription" close={()=>setTarget(null)}
        detail={'This permanently deletes the transcription of “'+target.title+'” for all recipients.'}
        remove={()=>api.command('transcript.delete',{run:target.id,confirm:target.title})}/>}
      {reading && <ArchivedTranscript api={api} run={reading} close={()=>open(null)}/>}
      {!files.length && (
        <div className="resource-empty">
          <Captions />
          <h3>{runs ? 'No transcriptions yet' : 'Loading transcriptions…'}</h3>
          {runs && <p>Meeting transcriptions shared with you appear here when they end.</p>}
        </div>
      )}
    </section>
  );
}
