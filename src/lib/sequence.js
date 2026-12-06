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

// FASTA (or a bare sequence) to [{name, sequence}].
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
  return records.map(r => ({name: r.name, sequence: cleanSequence(r.raw).sequence})).filter(r => r.sequence);
}

export const GC = s => {
  const bases = s.replace(/[^ACGT]/g, '').length;
  return bases ? (s.replace(/[^GC]/g, '').length / bases) * 100 : 0;
};
