import { captionText, speechDecoder } from './speechDecoder.mjs';

// Inference runs off the call UI thread. All model and runtime files ship with the app.
let recognizer;
async function loadRecognizer() {
  const root = new URL('/speech/', self.location.origin).href;
  const { env, pipeline } = await import(/* @vite-ignore */ root + 'transformers.min.js');
  env.allowRemoteModels = false;
  env.allowLocalModels = true;
  env.localModelPath = root;
  env.useBrowserCache = false;
  env.backends.onnx.wasm.numThreads = 1;
  env.backends.onnx.wasm.proxy = false;
  env.backends.onnx.wasm.wasmPaths = {
    mjs: root + 'ort-wasm-simd-threaded.jsep.js',
    wasm: root + 'ort-wasm-simd-threaded.jsep.wasm',
  };
  return pipeline('automatic-speech-recognition', 'whisper-small', {
    device: 'wasm',
    dtype: 'q8',
    local_files_only: true,
  });
}
self.onmessage = async ({ data }) => {
  try {
    recognizer ||= loadRecognizer();
    const pipe = await recognizer;
    if (data.load) {
      self.postMessage({ ready: true });
      return;
    }
    const { options, scores } = speechDecoder(pipe.model.generation_config, data.language);
    const result = await pipe(data.samples, options);
    const text = captionText(result.text, scores, data.samples.length / 16000);
    self.postMessage({ id: data.id, text });
  } catch (e) {
    self.postMessage({ id: data.id, error: e.message || 'Speech recognition failed.' });
  }
};
