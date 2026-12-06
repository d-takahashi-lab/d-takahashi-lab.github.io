/* Where the tools fetch sequences from. Kept apart from the tools themselves so that more than one of
   them can use the same files without pulling in the rest of a tool.

   Nothing is fetched from here: the browser of the person using a tool fetches directly from Ensembl,
   and this site distributes no sequence data. */

export const ENSEMBL = 'https://rest.ensembl.org';
export const geneUrl = id => `${ENSEMBL}/lookup/id/${id}?expand=1;content-type=application/json`;
export const cdnaUrl = id => `${ENSEMBL}/sequence/id/${id}?type=cdna;content-type=application/json`;

// All cDNA of one species, from the Ensembl Plants/Ensembl file server (gzip, CORS allowed).
export const CDNA_FILES = [
  {
    species: 'arabidopsis_thaliana',
    name: 'Arabidopsis thaliana (TAIR10)',
    url: 'https://ftp.ensemblgenomes.ebi.ac.uk/pub/plants/current/fasta/arabidopsis_thaliana/cdna/Arabidopsis_thaliana.TAIR10.cdna.all.fa.gz',
    size: 20 * 1024 * 1024,
  },
];
