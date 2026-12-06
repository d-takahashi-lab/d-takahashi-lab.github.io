/* Melting temperature by the nearest-neighbour method.
   Unified parameters of SantaLucia (1998) PNAS 95:1460, with the salt correction of SantaLucia (1998)
   for monovalent cations and the Mg2+/dNTP conversion of von Ahsen et al. (2001) Clin Chem 47:1956.
   Concentrations are in mM except the oligo, which is in nM. The conditions are reported with every
   result, because a melting temperature means nothing without them. */

const DH = { // kcal/mol
  AA: -7.9, TT: -7.9, AT: -7.2, TA: -7.2, CA: -8.5, TG: -8.5, GT: -8.4, AC: -8.4,
  CT: -7.8, AG: -7.8, GA: -8.2, TC: -8.2, CG: -10.6, GC: -9.8, GG: -8.0, CC: -8.0,
};
const DS = { // cal/(mol·K)
  AA: -22.2, TT: -22.2, AT: -20.4, TA: -21.3, CA: -22.7, TG: -22.7, GT: -22.4, AC: -22.4,
  CT: -21.0, AG: -21.0, GA: -22.2, TC: -22.2, CG: -27.2, GC: -24.4, GG: -19.9, CC: -19.9,
};
// Initiation, per SantaLucia (1998): with a terminal G·C or a terminal A·T.
const INIT = {GC: {h: 0.1, s: -2.8}, AT: {h: 2.3, s: 4.1}};

/* The conditions NCBI Primer-BLAST uses by default (Primer3 with PRIMER_TM_FORMULA=1 and
   PRIMER_SALT_CORRECTIONS=1). They are kept here so that the melting temperatures of this tool can be
   compared with the ones the laboratory already reads off Primer-BLAST; with these values the two
   agree to the second decimal. The oligo concentration is Primer-BLAST's 50 nM, which is lower than
   the primer concentration of an actual PCR: it is a condition for comparison, not a prediction of
   the reaction. */
export const TM_DEFAULTS = {
  monovalent: 50,   // mM Na+ (or K+)
  divalent: 1.5,    // mM Mg2+
  dntp: 0.6,        // mM total dNTP
  oligo: 50,        // nM
};

const R = 1.987; // cal/(mol·K)

/* The effective monovalent concentration, after taking the free Mg2+ (that left by the dNTPs) as its
   monovalent equivalent. Returns mM. */
export function saltEquivalent({monovalent, divalent, dntp}){
  const free = Math.max(divalent - dntp, 0);
  return monovalent + 120 * Math.sqrt(free);
}

/* The melting temperature in °C, or null for a sequence that is too short or not plain ACGT. */
export function tm(sequence, options = {}){
  const o = {...TM_DEFAULTS, ...options};
  const s = (sequence || '').toUpperCase();
  if (s.length < 2 || /[^ACGT]/.test(s)) return null;
  let h = 0, entropy = 0;
  for (let i = 0; i + 2 <= s.length; i++){
    const pair = s.slice(i, i + 2);
    h += DH[pair];
    entropy += DS[pair];
  }
  for (const end of [s[0], s[s.length - 1]]){
    const init = end === 'G' || end === 'C' ? INIT.GC : INIT.AT;
    h += init.h;
    entropy += init.s;
  }
  // A primer and its template are not self-complementary, so the oligo term is Ct/4.
  const ct = (o.oligo * 1e-9) / 4;
  const salt = saltEquivalent(o) / 1000; // mol/L
  const corrected = entropy + 0.368 * (s.length - 1) * Math.log(salt);
  return (h * 1000) / (corrected + R * Math.log(ct)) - 273.15;
}

/* The conditions as one line, for the method text and for exported files. */
export const tmConditions = (options = {}) => {
  const o = {...TM_DEFAULTS, ...options};
  return `nearest-neighbour (SantaLucia 1998), ${o.monovalent} mM monovalent, ${o.divalent} mM Mg2+, `
    + `${o.dntp} mM dNTP, ${o.oligo} nM primer`;
};
