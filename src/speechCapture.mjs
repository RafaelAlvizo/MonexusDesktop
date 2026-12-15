// Convert microphone frames to the 16 kHz, mono PCM expected by Whisper.
export function speechCapture(context, track, onStart, onSegment) {
  const source = context.createMediaStreamSource(new MediaStream([track]));
  const processor = context.createScriptProcessor(2048, 1, 1);
  const silent = context.createGain();
  silent.gain.value = 0;
  let frames = [],
    pre = [],
    start = null,
    length = 0,
    quiet = 0,
    voiced = 0,
    floor = 0.00035;
  let phase = 0,
    sum = 0,
    count = 0;
  function flush() {
    if (start !== null) {
      const pcm = new Float32Array(length);
      let offset = 0;
      for (const frame of frames) {
        pcm.set(frame, offset);
        offset += frame.length;
      }
      // Bring quiet microphones up to a usable level without clipping transients.
      let peak = 0;
      for (const sample of pcm) peak = Math.max(peak, Math.abs(sample));
      const gain = Math.min(32, 0.85 / Math.max(peak, 0.0001));
      for (let i = 0; i < pcm.length; i++) pcm[i] *= gain;
      onSegment(start, voiced >= 1600 ? pcm : null);
    }
    frames = [];
    pre = [];
    start = null;
    length = 0;
    quiet = 0;
    voiced = 0;
  }
  processor.onaudioprocess = (event) => {
    if (!track.enabled || track.readyState !== 'live') {
      flush();
      return;
    }
    const input = event.inputBuffer.getChannelData(0),
      samples = [];
    let energy = 0;
    for (const value of input) {
      phase += 16000;
      sum += value;
      count++;
      if (phase >= context.sampleRate) {
        const sample = sum / count;
        samples.push(sample);
        energy += sample * sample;
        phase -= context.sampleRate;
        sum = 0;
        count = 0;
      }
    }
    const frame = Float32Array.from(samples);
    const rms = Math.sqrt(energy / Math.max(frame.length, 1));
    const speech = rms >= Math.max(0.0008, floor * (start === null ? 2.3 : 1.6));
    if (!speech) floor += 0.025 * (Math.min(rms, 0.012) - floor);
    if (start === null) {
      if (!speech) {
        pre = [...pre.slice(-7), frame];
        return;
      }
      start = onStart();
      frames = pre;
      pre = [];
      length = frames.reduce((total, f) => total + f.length, 0);
    }
    frames.push(frame);
    length += frame.length;
    if (speech) {
      quiet = 0;
      voiced += frame.length;
    } else quiet += frame.length;
    // A short pause between sentences is useful context, especially for language
    // detection. Once we have eight seconds, prefer the next word boundary.
    if (quiet >= 19200 || (length >= 128000 && quiet >= 2400) || length >= 224000) flush();
  };
  source.connect(processor);
  processor.connect(silent);
  silent.connect(context.destination);
  return () => {
    processor.onaudioprocess = null;
    source.disconnect();
    processor.disconnect();
    silent.disconnect();
    flush();
  };
}
