// Runs Primer3 (release 2.6.1, compiled to WebAssembly by scripts/primer3/build.sh) on one Boulder-IO record.
// Works in the browser and in Node (tests). The sources are in vendor/primer3 (GPLv2).
import createPrimer3 from './primer3/primer3.mjs';

export const PRIMER3_VERSION = '2.6.1';

// Boulder-IO text for one record: TAG=value lines ended by "=".
export function boulder(tags){
  const lines = [];
  for (const [key, value] of Object.entries(tags)){
    if (value === undefined || value === null || value === '') continue;
    const text = String(value);
    if (/[\n\r=]/.test(text)) throw new Error(`Invalid value for ${key}`);
    lines.push(`${key}=${text}`);
  }
  return lines.join('\n') + '\n=\n';
}

// Parses Primer3 output (TAG=value lines) into an object.
export function parseBoulder(text){
  const out = {};
  for (const line of text.split('\n')){
    if (line === '=') break;
    const i = line.indexOf('=');
    if (i > 0) out[line.slice(0, i)] = line.slice(i + 1);
  }
  return out;
}

// Runs primer3_core on Boulder-IO text (any number of records) and returns its output {text, errors}.
export async function runBoulder(input){
  let text = '', errors = '';
  // In Node, Emscripten records primer3_core's exit status as the exit code of the whole process.
  const exitCode = globalThis.process?.exitCode;
  const module = await createPrimer3({
    print: s => { text += s + '\n'; },
    printErr: s => { errors += s + '\n'; },
  });
  module.FS.writeFile('/input.txt', input);
  try {
    module.callMain(['/input.txt']);
  } catch (e){
    if (e?.name !== 'ExitStatus') throw e;
  } finally {
    if (globalThis.process) globalThis.process.exitCode = exitCode;
  }
  return {text, errors};
}

// Runs primer3_core on one record and returns {tags, text}. A fresh instance is used for every run,
// so nothing is carried over from earlier runs.
export async function runPrimer3(tags){
  const {text, errors} = await runBoulder(boulder(tags));
  const out = parseBoulder(text);
  if (errors.trim() && !out.PRIMER_ERROR) out.PRIMER_ERROR = errors.trim();
  return {tags: out, text};
}

// The pairs (or single primers) Primer3 returned, as plain objects.
// For right primers, position is the 5' end (the rightmost base), as in Primer3's output.
export function pairs(out){
  const n = Number(out.PRIMER_PAIR_NUM_RETURNED || 0);
  // With thermodynamic alignment off, Primer3 reports alignment scores without the _TH suffix.
  const value = key => Number(out[`${key}_TH`] ?? out[key]);
  const primer = (side, i) => {
    const [position, length] = (out[`PRIMER_${side}_${i}`] || '').split(',').map(Number);
    return {
      sequence: out[`PRIMER_${side}_${i}_SEQUENCE`],
      position, length,
      tm: Number(out[`PRIMER_${side}_${i}_TM`]),
      gc: Number(out[`PRIMER_${side}_${i}_GC_PERCENT`]),
      selfAny: value(`PRIMER_${side}_${i}_SELF_ANY`),
      selfEnd: value(`PRIMER_${side}_${i}_SELF_END`),
      hairpin: value(`PRIMER_${side}_${i}_HAIRPIN`),
      endStability: Number(out[`PRIMER_${side}_${i}_END_STABILITY`]),
      penalty: Number(out[`PRIMER_${side}_${i}_PENALTY`]),
    };
  };
  return Array.from({length: n}, (_, i) => ({
    left: primer('LEFT', i),
    right: primer('RIGHT', i),
    productSize: Number(out[`PRIMER_PAIR_${i}_PRODUCT_SIZE`]),
    productTm: Number(out[`PRIMER_PAIR_${i}_PRODUCT_TM`]),
    complAny: value(`PRIMER_PAIR_${i}_COMPL_ANY`),
    complEnd: value(`PRIMER_PAIR_${i}_COMPL_END`),
    penalty: Number(out[`PRIMER_PAIR_${i}_PENALTY`]),
  }));
}
