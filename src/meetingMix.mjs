import workletUrl from '@sapphi-red/web-noise-suppressor/rnnoiseWorklet.js?url';
import wasmUrl from '@sapphi-red/web-noise-suppressor/rnnoise.wasm?url';
import simdUrl from '@sapphi-red/web-noise-suppressor/rnnoise_simd.wasm?url';

// Keep one outgoing audio track while the microphone and presentation change independently.
export function meetingMix(context) {
  const output = context.createMediaStreamDestination();
  // Keep the sender compatible with peers that negotiated a mono microphone.
  output.channelCount = 1;
  let mic = null, screen = null, gateTimer, neural, ready;
  let voiceTrack = null, suppressVoice = false, presenting = false;
  function clearMic() {
    clearInterval(gateTimer);
    if (neural) { neural.onprocessorerror=null; neural.destroy(); neural.disconnect(); neural=null; }
    mic?.forEach(node => node.disconnect());
    mic = null;
  }
  function microphone(track, suppress) {
    voiceTrack = track;
    suppressVoice = suppress;
    clearMic();
    if (!track) return;
    const input = context.createMediaStreamSource(new MediaStream([track]));
    mic = [input];
    // During a presentation use the microphone's capture-time processing.
    // A backgrounded meeting window can throttle the timer driving the voice gate.
    if (!suppress || presenting) { input.connect(output); return; }
    const filter = context.createBiquadFilter(), meter = context.createAnalyser(), gate = context.createGain();
    filter.type = 'highpass'; filter.frequency.value = 95;
    meter.fftSize = 1024;
    input.connect(filter); filter.connect(meter); filter.connect(gate); gate.connect(output);
    mic.push(filter, meter, gate);
    const samples = new Float32Array(meter.fftSize);
    let floor = 0.002, lastVoice = -Infinity;
    gateTimer = setInterval(() => {
      meter.getFloatTimeDomainData(samples);
      let sum = 0;
      for (const value of samples) sum += value * value;
      const rms = Math.sqrt(sum / samples.length), now = context.currentTime;
      if (rms > Math.max(0.005, floor * 2.6)) lastVoice = now;
      else if (rms > 0) floor += 0.04 * (Math.min(rms, 0.018) - floor);
      const talking = now - lastVoice < 0.18;
      gate.gain.setTargetAtTime(talking ? 1 : 0.12, now, talking ? 0.006 : 0.07);
    }, 20);
    if (!context.audioWorklet || context.sampleRate !== 48000) return;
    const capture = mic;
    ready ||= import('@sapphi-red/web-noise-suppressor').then(async ({loadRnnoise, RnnoiseWorkletNode}) => {
      const [binary] = await Promise.all([loadRnnoise({url:wasmUrl,simdUrl}), context.audioWorklet.addModule(workletUrl)]);
      if (!WebAssembly.validate(binary)) throw Error('The local speech filter is unavailable.');
      return () => new RnnoiseWorkletNode(context, {wasmBinary:binary,maxChannels:1});
    });
    ready.then(create => {
      if (mic !== capture) return;
      const node = create();
      node.channelCount = 1; node.channelCountMode = 'explicit';
      node.connect(output); filter.connect(node); gate.disconnect(output);
      neural = node;
      node.onprocessorerror = () => {
        if (neural !== node) return;
        filter.disconnect(node); node.disconnect(); node.destroy(); neural=null; gate.connect(output);
      };
    }).catch(() => { /* Native suppression and the speech gate continue while the worklet is unavailable. */ });
  }
  return {
    track: output.stream.getAudioTracks()[0], microphone,
    presentation(track, active) {
      const wasPresenting = presenting;
      presenting = active;
      screen?.disconnect(); screen = null;
      if (track) { screen = context.createMediaStreamSource(new MediaStream([track])); screen.connect(output); }
      if (voiceTrack && wasPresenting !== presenting) microphone(voiceTrack, suppressVoice);
    },
    close() { clearMic(); screen?.disconnect(); output.stream.getTracks().forEach(t => t.stop()); output.disconnect(); },
  };
}
