import { capturePreferredDevice } from './meetingPreferences.mjs';

// Keep the physical camera separate from the optional processed WebRTC track.
export function callVideo({ devices, picker, send, sendAudio = async () => {}, protect, changed, failed, initialDeviceId = '', initialEffect = { mode:'none' }, processCamera }) {
  let current = null, source = '', deviceId = initialDeviceId, restoreCamera = false;
  let effect = initialEffect, pending = Promise.resolve();
  let privacy, pickerGeneration = 0;
  const lifetime = new AbortController();
  const stopped = () => lifetime.signal.aborted;
  function queue(operation) {
    const result = pending.then(() => { if (!stopped()) return operation(); });
    pending = result.catch(() => {});
    return result;
  }
  function release(item, keepInput) {
    if (!item) return;
    item.processed?.close();
    if (item.input !== keepInput) for (const track of item.input.getTracks()) {
      track.onended = null; track.stop();
    }
  }
  const capture = id => devices.getUserMedia({ audio:false, video:{
    width:{ideal:640}, height:{ideal:360}, frameRate:{ideal:15,max:24}, ...(id ? { deviceId:{exact:id} } : {}),
  } });
  async function replace(input, kind, background = effect) {
    const next = input && { input, output:input };
    try {
      if (stopped()) return;
      if (kind === 'camera' && background.mode !== 'none') {
        next.processed = await processCamera(input, background, lifetime.signal, error => {
          queue(async () => {
            if (current === next) { await replace(null, ''); failed(error); }
          }).catch(failed);
        });
        next.output = next.processed.stream;
      }
      if (stopped()) return;
      const track = next?.output.getVideoTracks()[0];
      if (input && (!track || track.readyState === 'ended' || input.getVideoTracks()[0].readyState === 'ended'))
        throw Error('The video device stopped.');
      await send(track || null);
      await sendAudio(kind === 'screen' ? input?.getAudioTracks?.()[0] || null : null, kind === 'screen');
      if (stopped()) return;
      release(current, input);
      current = next;
      source = kind;
      if (input) input.getVideoTracks()[0].onended = () => queue(async () => {
        if (current !== next) return;
        if (kind === 'screen') await stopSharing();
        else await replace(null, '');
      }).catch(failed);
      changed({ stream:next?.output || null, source });
    } catch (e) {
      if (!stopped()) {
        await send(current?.output.getVideoTracks()[0] || null).catch(() => {});
        await sendAudio(source === 'screen' ? current?.input.getAudioTracks?.()[0] || null : null, source === 'screen').catch(() => {});
      }
      throw e;
    } finally {
      if (next !== current) release(next, current?.input);
    }
  }
  async function stopSharing() {
    const restore = restoreCamera;
    restoreCamera = false;
    release(current);
    privacy?.release();
    privacy = null;
    await sendAudio(null);
    if (restore && !stopped()) {
      try { await replace(await capturePreferredDevice(deviceId, capture), 'camera'); return; }
      catch (error) { await replace(null, ''); throw error; }
    }
    await replace(null, '');
  }
  return {
    camera: () => queue(async () => {
      if (source === 'screen') return;
      if (source === 'camera') await replace(null, '');
      else await replace(await capturePreferredDevice(deviceId, capture), 'camera');
    }),
    select: id => queue(async () => {
      if (source === 'camera' && id !== deviceId) await replace(await capture(id), 'camera');
      deviceId = id;
    }),
    background: value => queue(async () => {
      if (source === 'camera') await replace(current.input, 'camera', value);
      effect = value;
    }),
    stopCamera: () => queue(async () => {
      restoreCamera = false;
      if (source === 'camera') await replace(null, '');
    }),
    stopScreen: () => queue(async () => { if (source === 'screen') await stopSharing(); }),
    cancelPicker() { pickerGeneration++; picker?.cancel(); },
    share(surface = 'window') {
      const generation = pickerGeneration;
      return queue(async () => {
        if (generation !== pickerGeneration) return;
        if (source === 'screen') return stopSharing();
        privacy = protect?.();
        let stream;
        try {
          // Open the native picker within the button's user activation.
          const options = {
            video:{displaySurface:surface,cursor:"always"}, audio:{restrictOwnAudio:true},
            monitorTypeSurfaces:surface === 'window' ? 'exclude' : 'include', surfaceSwitching:'exclude',
            windowAudio:'window', systemAudio:'exclude',
          };
          stream = await (picker ? picker.choose(options) : devices.getDisplayMedia(options));
          if (stopped()) return;
          await privacy?.ready;
          if (stopped() || generation !== pickerGeneration) return;
          if (surface === 'window' && !['window','browser'].includes(stream.getVideoTracks()[0]?.getSettings?.().displaySurface))
            throw Error('Choose an application window or tab to keep desktop notifications private.');
          restoreCamera = source === 'camera';
          await replace(stream, 'screen');
        } catch (error) {
          if (!['NotAllowedError','AbortError'].includes(error.name)) throw error;
        } finally {
          if (!stream || current?.input !== stream) {
            if (stream) release({input:stream});
            privacy?.release();
            privacy = null;
          }
        }
      });
    },
    close() {
      lifetime.abort();
      picker?.close();
      release(current);
      current = null;
      privacy?.release();
      privacy = null;
    },
  };
}
