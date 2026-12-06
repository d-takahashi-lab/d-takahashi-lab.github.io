// Sequence helpers shared by the primer design tools. No DOM here.

const COMPLEMENT = {A: 'T', C: 'G', G: 'C', T: 'A', N: 'N'};
export const reverseComplement = s => Array.from(s).reverse().map(c => COMPLEMENT[c] || 'N').join('');

// Keeps the bases of a sequence (upper case); other IUPAC codes become N. Returns {sequence, dropped}.
export function cleanSequence(text){
  let dropped = 0, sequence = '';
  for (const c of text.toUpperCase()){
    if ('ACGTN'.includes(c)) sequence += c;
    else if ('RYSWKMBDHVU'.includes(c)) sequence += c === 'U' ? 'T' : 'N';
    else if (!/[\s\d*\-.]/.test(c)) dropped++;
  }
  return {sequence, dropped};
}

// FASTA (or a bare sequence) to [{name, sequence, ambiguous}].
export function parseFasta(text){
  const records = [];
  let current = null;
  for (const line of text.split(/\r?\n/)){
    if (line.startsWith('>')){
      current = {name: line.slice(1).trim(), raw: ''};
      records.push(current);
    } else if (line.trim()){
      if (!current){ current = {name: '', raw: ''}; records.push(current); }
      current.raw += line;
    }
  }
  return records
    .map(r => {
      const {sequence, dropped} = cleanSequence(r.raw);
      return {name: r.name, sequence, dropped, ambiguous: (sequence.match(/N/g) || []).length};
    })
    .filter(r => r.sequence);
}

// The first word of a FASTA header, which is usually the accession or gene name.
export const fastaId = name => (name || '').split(/\s+/)[0] || '';

export const GC = s => {
  const bases = s.replace(/[^ACGT]/g, '').length;
  return bases ? (s.replace(/[^GC]/g, '').length / bases) * 100 : 0;
};

// The longest run of one base.
export function longestRun(s){
  let best = 0, run = 0, last = '';
  for (const c of s){
    run = c === last ? run + 1 : 1;
    last = c;
    if (run > best) best = run;
  }
  return best;
}

const CODONS = {
  TTT: 'F', TTC: 'F', TTA: 'L', TTG: 'L', CTT: 'L', CTC: 'L', CTA: 'L', CTG: 'L',
  ATT: 'I', ATC: 'I', ATA: 'I', ATG: 'M', GTT: 'V', GTC: 'V', GTA: 'V', GTG: 'V',
  TCT: 'S', TCC: 'S', TCA: 'S', TCG: 'S', CCT: 'P', CCC: 'P', CCA: 'P', CCG: 'P',
  ACT: 'T', ACC: 'T', ACA: 'T', ACG: 'T', GCT: 'A', GCC: 'A', GCA: 'A', GCG: 'A',
  TAT: 'Y', TAC: 'Y', TAA: '*', TAG: '*', CAT: 'H', CAC: 'H', CAA: 'Q', CAG: 'Q',
  AAT: 'N', AAC: 'N', AAA: 'K', AAG: 'K', GAT: 'D', GAC: 'D', GAA: 'E', GAG: 'E',
  TGT: 'C', TGC: 'C', TGA: '*', TGG: 'W', CGT: 'R', CGC: 'R', CGA: 'R', CGG: 'R',
  AGT: 'S', AGC: 'S', AGA: 'R', AGG: 'R', GGT: 'G', GGC: 'G', GGA: 'G', GGG: 'G',
};

/* The standard genetic code. Codons with an ambiguous base become X, and a partial codon at the end is
   left out. */
export function translate(dna){
  let out = '';
  for (let i = 0; i + 3 <= dna.length; i += 3) out += CODONS[dna.slice(i, i + 3)] || 'X';
  return out;
}

export const STOP_CODONS = ['TAA', 'TAG', 'TGA'];
export const isStop = codon => STOP_CODONS.includes(codon);
