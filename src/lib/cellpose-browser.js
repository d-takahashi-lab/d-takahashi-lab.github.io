// Loads ONNX Runtime Web and the cyto3 model from site-public/cellpose/ the first time Cellpose is
// used (about 56 MB, then cached by the browser), and runs the network on the GPU (WebGPU) when the
// browser offers it, otherwise on the CPU (WebAssembly).
import {cellpose} from './cellpose.js';

const DIR = `${import.meta.env.BASE_URL}cellpose/`;
let ready = null;

async function load(){
  const ort = await import(/* @vite-ignore */ `${DIR}ort.webgpu.bundle.min.mjs`);
  ort.env.wasm.wasmPaths = DIR;
  // threads need a cross-origin isolated page, which GitHub Pages cannot provide
  ort.env.wasm.numThreads = self.crossOriginIsolated ? Math.min(8, navigator.hardwareConcurrency || 4) : 1;
  const model = new Uint8Array(await (await fetch(`${DIR}cyto3.onnx`)).arrayBuffer());
  let session = null, device = 'cpu';
  if ('gpu' in navigator) {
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

export const cellposeLoaded = () => ready !== null;

// gray: brightness with the cell walls bright (w × h); diameter in pixels.
// Returns {labels, n, device, time}.
export async function runCellpose(gray, w, h, diameter, onProgress){
  if (!ready) ready = load().catch(e => { ready = null; throw e; });
  const {run, device} = await ready;
  const r = await cellpose(gray, w, h, diameter, run, {onProgress});
  return {...r, device};
}
