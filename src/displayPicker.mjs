// The capture prompt belongs to this frame. Removing it dismisses a pending
// browser request without navigating the meeting or interrupting its microphone.
export function displayPicker(doc = document) {
  function mount() {
    const frame = doc.createElement('iframe');
    frame.hidden = true;
    frame.allow = 'display-capture';
    frame.title = 'Screen sharing picker';
    doc.body.append(frame);
    return frame;
  }
  let frame = mount(), pending = null;
  function dismiss(reopen) {
    const request = pending;
    pending = null;
    frame?.remove();
    frame = reopen ? mount() : null;
    request?.reject(new DOMException('Sharing cancelled.', 'AbortError'));
  }
  return {
    choose(options) {
      if (pending || !frame) throw Error('Screen sharing is unavailable.');
      const capture = frame.contentWindow.navigator.mediaDevices.getDisplayMedia(options);
      return new Promise((resolve, reject) => {
        const request = pending = { reject };
        capture.then(stream => {
          if (request !== pending) { stream.getTracks().forEach(track => track.stop()); return; }
          pending = null;
          resolve(stream);
        }, error => {
          if (request === pending) { pending = null; reject(error); }
        });
      });
    },
    cancel() { if (pending) dismiss(true); },
    close() { dismiss(false); },
  };
}
