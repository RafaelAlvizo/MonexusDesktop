let opening;
const events = 'monexus-recordings';

function db() {
  if (!opening)
    opening = new Promise((resolve, reject) => {
      const request = indexedDB.open('monexus-meeting-recordings', 1);
      request.onupgradeneeded = () => {
        request.result
          .createObjectStore('recordings', { keyPath: 'id' })
          .createIndex('account', 'uid');
        request.result.createObjectStore('chunks', { keyPath: ['id', 'part'] });
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => {
        opening = null;
        reject(request.error);
      };
    });
  return opening;
}
function result(request) {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}
function commit(tx) {
  return new Promise((resolve, reject) => {
    tx.oncomplete = resolve;
    tx.onabort = () => reject(tx.error || Error('Could not store the recording.'));
  });
}
function broadcast(uid, offer = false) {
  const detail = { uid, offer };
  window.dispatchEvent(new CustomEvent(events, { detail }));
  const channel = new BroadcastChannel(events);
  channel.postMessage(detail);
  channel.close();
}
export function watchRecordings(uid, listener) {
  const channel = new BroadcastChannel(events);
  const receive = (detail) => {
    if (detail?.uid === uid) listener(detail.offer);
  };
  const local = (e) => receive(e.detail);
  channel.onmessage = (e) => receive(e.data);
  window.addEventListener(events, local);
  return () => {
    channel.close();
    window.removeEventListener(events, local);
  };
}
export async function unsavedRecordings(uid) {
  const database = await db();
  const items = await result(
    database.transaction('recordings').objectStore('recordings').index('account').getAll(uid),
  );
  const recovered = await Promise.all(
    items.map(async (item) => {
      if (item.state !== 'recording' || !item.size || !navigator.locks) return item;
      return navigator.locks.request(events + item.id, { ifAvailable: true }, async (lock) => {
        if (!lock) return item;
        const tx = database.transaction('recordings', 'readwrite'),
          done = commit(tx),
          store = tx.objectStore('recordings');
        const latest = await result(store.get(item.id));
        if (latest?.state === 'recording') {
          latest.state = 'ready';
          store.put(latest);
        }
        await done;
        return latest;
      });
    }),
  );
  return recovered
    .filter((item) => item?.size && item.state === 'ready')
    .sort((a, b) => b.created - a.created);
}
async function remove(record) {
  const database = await db(),
    tx = database.transaction(['recordings', 'chunks'], 'readwrite'),
    done = commit(tx);
  tx.objectStore('chunks').delete(
    IDBKeyRange.bound([record.id, 0], [record.id, Number.MAX_SAFE_INTEGER]),
  );
  tx.objectStore('recordings').delete(record.id);
  await done;
}
export async function discardRecording(record) {
  await remove(record);
  broadcast(record.uid);
}
export function recordingDestination(name) {
  if (!window.showSaveFilePicker) return Promise.resolve({ download: true });
  return window
    .showSaveFilePicker({
      suggestedName: name,
      types: [{ description: 'Meeting audio', accept: { 'audio/webm': ['.webm'] } }],
    })
    .then(
      (handle) => ({ handle }),
      (error) => ({ error }),
    );
}
async function* audioChunks(record) {
  const database = await db();
  for (let first = 0; first < record.parts; first += 24) {
    const batch = await result(
      database
        .transaction('chunks')
        .objectStore('chunks')
        .getAll(
          IDBKeyRange.bound(
            [record.id, first],
            [record.id, Math.min(first + 23, record.parts - 1)],
          ),
        ),
    );
    if (batch.length !== Math.min(24, record.parts - first))
      throw Error('This recording is no longer available on this device.');
    for (const { blob } of batch) yield blob;
  }
}
export async function recordingBlob(record, signal) {
  const parts = [];
  for await (const chunk of audioChunks(record)) {
    signal?.throwIfAborted();
    parts.push(chunk);
  }
  return new Blob(parts, { type: 'audio/webm' });
}
export async function saveRecording(record, destination) {
  const picked = await destination;
  if (picked.error?.name === 'AbortError') return false;
  if (picked.error) throw picked.error;
  const writer = picked.handle && (await picked.handle.createWritable()),
    chunks = [];
  try {
    for await (const blob of audioChunks(record)) {
      if (writer) await writer.write(blob);
      else chunks.push(blob);
    }
    if (writer) await writer.close();
    else {
      const url = URL.createObjectURL(new Blob(chunks, { type: 'audio/webm' })),
        link = document.createElement('a');
      link.href = url;
      link.download = record.name;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 60000);
    }
  } catch (error) {
    await writer?.abort().catch(() => {});
    throw error;
  }
  if (writer) await remove(record);
  broadcast(record.uid);
  return true;
}
export function offerRecording(record, offer = false) {
  if (record) broadcast(record.uid, offer);
}

export async function prepareAudioRecording(title, uid, onError) {
  const mimeType = 'audio/webm;codecs=opus';
  if (!window.MediaRecorder?.isTypeSupported(mimeType))
    throw Error('This device cannot record WebM meeting audio.');
  const created = Date.now(),
    name =
      (title || 'Meeting').replace(/[<>:"/\\|?*\x00-\x1f]/g, '-').slice(0, 80) +
      ' ' +
      new Date(created).toISOString().slice(0, 19).replace(/:/g, '-') +
      '.webm';
  const record = {
    id: crypto.randomUUID(),
    uid,
    title,
    name,
    created,
    parts: 0,
    size: 0,
    state: 'recording',
  };
  const sources = new Map(),
    context = new AudioContext();
  let releaseLock = () => {},
    started = false;
  let dest,
    recorder,
    database,
    chain = Promise.resolve(),
    stopping = false,
    resolve,
    reject,
    fault;
  const finished = new Promise((yes, no) => {
    resolve = yes;
    reject = no;
  });
  finished.catch(() => {});
  function release() {
    sources.forEach((source) => source.disconnect());
    sources.clear();
    dest?.stream.getTracks().forEach((track) => track.stop());
    context.close().catch(() => {});
  }
  try {
    if (navigator.locks)
      await new Promise((acquired, denied) => {
        navigator.locks
          .request(
            events + record.id,
            () =>
              new Promise((unlock) => {
                releaseLock = unlock;
                acquired();
              }),
          )
          .catch(denied);
      });
    await context.resume();
    database = await db();
    dest = context.createMediaStreamDestination();
    recorder = new MediaRecorder(dest.stream, { mimeType, audioBitsPerSecond: 96000 });
  } catch (error) {
    releaseLock();
    release();
    throw error;
  }
  function sync(tracks) {
    const live = new Set(tracks.filter((track) => track?.readyState === 'live'));
    for (const [track, node] of sources)
      if (!live.has(track)) {
        node.disconnect();
        sources.delete(track);
      }
    for (const track of live)
      if (!sources.has(track)) {
        const node = context.createMediaStreamSource(new MediaStream([track]));
        node.connect(dest);
        sources.set(track, node);
      }
  }
  function failed(error) {
    if (!fault) {
      fault = error;
      onError(error);
    }
  }
  recorder.ondataavailable = ({ data }) => {
    if (!data.size) return;
    chain = chain
      .then(async () => {
        if (fault) return;
        const tx = database.transaction(['recordings', 'chunks'], 'readwrite'),
          done = commit(tx);
        tx.objectStore('chunks').put({ id: record.id, part: record.parts, blob: data });
        const next = { ...record, parts: record.parts + 1, size: record.size + data.size };
        tx.objectStore('recordings').put(next);
        await done;
        Object.assign(record, next);
      })
      .catch(failed);
  };
  recorder.onerror = (e) => failed(e.error || Error('The audio recorder stopped.'));
  recorder.onstop = async () => {
    release();
    try {
      await chain;
      if (!record.size) {
        if (fault) throw fault;
        resolve(null);
        return;
      }
      record.state = 'ready';
      const tx = database.transaction('recordings', 'readwrite'),
        done = commit(tx);
      tx.objectStore('recordings').put(record);
      await done;
      resolve(record);
    } catch (error) {
      reject(error);
    } finally {
      releaseLock();
    }
  };
  return {
    name,
    sync,
    start() {
      recorder.start(1000);
      started = true;
    },
    stop() {
      if (!stopping) {
        stopping = true;
        if (recorder.state !== 'inactive') recorder.stop();
        else if (!started) {
          releaseLock();
          release();
          resolve(null);
        }
      }
      return finished;
    },
  };
}
