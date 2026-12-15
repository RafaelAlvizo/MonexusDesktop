import { speechCapture } from './speechCapture.mjs';
import { newId } from '../functions/core/model.mjs';

async function retry(job) {
  for (let attempt = 0; ; attempt++) {
    try {
      return await job();
    } catch (error) {
      if (
        attempt === 3 ||
        !/unavailable|deadline-exceeded|network|internal/i.test(error.code || error.message)
      )
        throw error;
      await new Promise((r) => setTimeout(r, 500 * 2 ** attempt));
    }
  }
}

// The relay keeps a separate capture and queue for each speaker.
// Run one model per window and serialize inference across those independent streams.
let sharedModel;
function acquireModel() {
  if (!sharedModel) {
    const worker = new Worker(new URL('./speechWorker.mjs', import.meta.url), { type: 'module' });
    let pending,
      broken,
      queue = Promise.resolve(),
      owners = 0;
    function terminate(error) {
      broken = error;
      worker.terminate();
      pending?.reject(error);
    }
    function request(message, transfer = []) {
      if (broken) return Promise.reject(broken);
      return new Promise((resolve, reject) => {
        pending = { resolve, reject };
        const timeout = setTimeout(
          () => terminate(new Error('Speech recognition timed out on this device.')),
          message.load ? 120000 : 60000,
        );
        pending.resolve = (value) => {
          clearTimeout(timeout);
          pending = null;
          resolve(value);
        };
        pending.reject = (error) => {
          clearTimeout(timeout);
          pending = null;
          reject(error);
        };
        try {
          worker.postMessage(message, transfer);
        } catch (error) {
          pending.reject(error);
        }
      });
    }
    worker.onmessage = ({ data }) =>
      data.error ? pending?.reject(new Error(data.error)) : pending?.resolve(data);
    worker.onerror = (event) =>
      terminate(new Error(event.message || 'Speech recognition could not start.'));
    const ready = request({ load: true });
    const model = {
      ready,
      retain() {
        owners++;
      },
      recognize(id, samples, language) {
        const result = queue
          .then(() => ready)
          .then(() => request({ id, samples, language }, [samples.buffer]));
        queue = result.catch(() => {});
        return result;
      },
      release() {
        if (--owners === 0) {
          if (sharedModel === model) sharedModel = null;
          terminate(new Error('Speech recognition ended.'));
        }
      },
    };
    sharedModel = model;
  }
  sharedModel.retain();
  return sharedModel;
}

export function liveSpeech(api, room, session, run, speaker, report, fallback = report) {
  const args = { room, session, run: run.id, speaker };
  let model,
    detach,
    tail = Promise.resolve(),
    stopping,
    outstanding = 0,
    broken = false;
  function begin() {
    if (broken || outstanding >= 18) {
      if (!broken) fallback('Speech recognition is behind on this device. Some speech may be missing.');
      return {};
    }
    if (outstanding === 3 && run.multiTrack && speaker !== run.relay)
      fallback('Speech recognition is catching up. Switching to individual microphones.');
    const line = newId('line');
    const accepted = retry(() => api.command('transcript.begin', { ...args, line })).then(
      () => true,
      (error) => {
        if (!stopping && !/transcription has stopped/i.test(error.message)) report(error.message);
        return false;
      },
    );
    outstanding++;
    return { line, accepted };
  }
  function segment({ line, accepted }, samples) {
    if (!line) return;
    tail = tail
      .then(async () => {
        if (!(await accepted)) return;
        let text = samples ? '(inaudible)' : '';
        try {
          if (samples && !broken) text = (await model.recognize(line, samples, run.language)).text;
        } catch (error) {
          if (!stopping) fallback(error.message);
        } finally {
          await retry(() => api.command('transcript.finish', { ...args, line, text }));
        }
      })
      .catch((error) => report(error.message))
      .finally(() => {
        outstanding--;
      });
  }
  return {
    attach(context, track) {
      detach?.();
      detach = null;
      if (stopping || !track || !context) return;
      try {
        if (!model) {
          model = acquireModel();
          model.ready.catch((error) => {
            broken = true;
            if (!stopping) fallback(error.message);
          });
        }
        detach = speechCapture(context, track, begin, segment);
      } catch (error) {
        fallback(error.message);
      }
    },
    stop() {
      if (!stopping) {
        detach?.();
        detach = null;
        stopping = tail.finally(() => model?.release());
      }
      return stopping;
    },
  };
}
