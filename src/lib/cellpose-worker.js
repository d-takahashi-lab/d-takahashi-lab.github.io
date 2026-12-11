// Runs Cellpose off the page's main thread, so the page stays responsive while the model loads (the
// first time) and while cells are detected. Messages in: {id, type: 'load' | 'run', dir, gray, w, h,
// diameter, minPx}; out: {id, type: 'loaded' | 'progress' | 'done' | 'error', …}.
import {cellpose, clipToRegion} from './cellpose.js';

let ready = null;
async function load(dir){
  const ort = await import(/* @vite-ignore */ `${dir}ort.webgpu.bundle.min.mjs`);
  ort.env.wasm.wasmPaths = dir;
  // threads need a cross-origin isolated page, which GitHub Pages cannot provide
  ort.env.wasm.numThreads = self.crossOriginIsolated ? Math.min(8, navigator.hardwareConcurrency || 4) : 1;
  const model = new Uint8Array(await (await fetch(`${dir}cyto3.onnx`)).arrayBuffer());
  let session = null, device = 'cpu';
  if (navigator.gpu) {
    try {
      if (await navigator.gpu.requestAdapter()) { session = await ort.InferenceSession.create(model, {executionProviders: ['webgpu']}); device = 'gpu'; }
    } catch { session = null; }
  }
  if (!session) session = await ort.InferenceSession.create(model, {executionProviders: ['wasm']});
  const run = async (batch, n, ly, lx) => {
    const out = await session.run({x: new ort.Tensor('float32', batch, [n, 2, ly, lx])});
    return out.y.getData ? await out.y.getData() : out.y.data;
  };
  return {run, device};
}

// One job at a time: the network must not run twice at once (with WebGPU a second run would hang).
// A run that a newer run has replaced while waiting is skipped.
let queue = Promise.resolve(), latestRun = 0;
self.onmessage = ({data}) => {
  if (data.type === 'run') latestRun = data.id;
  queue = queue.then(() => handle(data));
};
async function handle(data){
  const {id} = data;
  try {
    if (data.type === 'run' && id !== latestRun) return self.postMessage({id, type: 'error', message: 'superseded'});
    if (!ready) ready = load(data.dir).catch(e => { ready = null; throw e; });
    const {run, device} = await ready;
    if (data.type === 'load') return self.postMessage({id, type: 'done', device});
    self.postMessage({id, type: 'loaded'});
    const {gray, w, h, diameter, minPx} = data;
    const r = await cellpose(gray, w, h, diameter, run, {onProgress: (a, b) => self.postMessage({id, type: 'progress', a, b})});
    // cells smaller than minPx pixels are noise; the rest are numbered 1…n
    const {labels, n} = clipToRegion(r.labels, new Uint8Array(w * h).fill(1), w, h, minPx);
    self.postMessage({id, type: 'done', labels, n, device}, [labels.buffer]);
  } catch (e) {
    self.postMessage({id, type: 'error', message: String(e?.message || e)});
  }
}
