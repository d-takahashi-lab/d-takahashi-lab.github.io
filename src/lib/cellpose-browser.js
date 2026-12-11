// Cellpose in the page: ONNX Runtime Web and the cyto3 model are loaded from site-public/cellpose/ the
// first time they are needed (about 56 MB, then cached by the browser), and everything runs in a
// worker (cellpose-worker.js) so that the page does not freeze. The network runs on the GPU (WebGPU)
// when the browser offers it, otherwise on the CPU (WebAssembly).
const DIR = new URL(`${import.meta.env.BASE_URL}cellpose/`, location.href).href;
let worker = null, nextId = 1, loaded = false;
const jobs = new Map();

function getWorker(){
  if (worker) return worker;
  worker = new Worker(new URL('./cellpose-worker.js', import.meta.url), {type: 'module'});
  worker.onmessage = ({data}) => {
    const job = jobs.get(data.id);
    if (!job) return;
    if (data.type === 'loaded') { loaded = true; job.onLoaded?.(); }
    else if (data.type === 'progress') job.onProgress?.(data.a, data.b);
    else { jobs.delete(data.id); if (data.type === 'done') { loaded = true; job.resolve(data); } else job.reject(new Error(data.message)); }
  };
  worker.onerror = e => { for (const job of jobs.values()) job.reject(new Error(e.message || 'worker')); jobs.clear(); worker = null; };
  return worker;
}
function post(msg, transfer = [], handlers = {}){
  const id = nextId++;
  return new Promise((resolve, reject) => {
    jobs.set(id, {resolve, reject, ...handlers});
    getWorker().postMessage({id, dir: DIR, ...msg}, transfer);
  });
}

export const cellposeLoaded = () => loaded;
// Starts loading the model in the background (e.g. as soon as an image is opened).
export function preloadCellpose(){ if (!loaded) post({type: 'load'}).catch(() => {}); }

// gray: brightness with the cell walls bright (w × h); diameter in pixels; cells under minPx pixels are
// dropped. Returns {labels, n, device}. gray is handed over to the worker (not usable afterwards).
export function runCellpose(gray, w, h, diameter, minPx, {onProgress, onLoaded} = {}){
  return post({type: 'run', gray, w, h, diameter, minPx}, [gray.buffer], {onProgress, onLoaded});
}
