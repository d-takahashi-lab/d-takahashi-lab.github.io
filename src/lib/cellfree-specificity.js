/* Cross-amplification: what else a pair of gene-specific primers would amplify in a reference.

   Only the gene-specific annealing part is searched. The common 5' tails are not in the template at
   the 1st PCR, so including them would describe a reaction that does not happen.

   What is reported is what the search found in the reference supplied, under the conditions set. It
   is not a statement about the genome of the organism, and not a promise about the bench. */

import {findProducts, alignment, sitePosition, SEARCH_DEFAULTS} from './cellfree-reference.js';
import {
  candidates, DEFAULTS, PREFERRED, EXTENDED, GRADES,
  selectRegion, designPrimers, manualPrimers, expressionTemplate, WHEAT_GERM_SPLIT_PCR, WARNING,
} from './cellfree.js';

export {SEARCH_DEFAULTS};

/* One pair against one reference. `isTarget(entry)` says which reference sequences are the intended
   template (by default, the sequence whose id matches `targetId`). */
export function crossAmplification(reference, pair, options = {}, isTarget = () => false){
  const found = findProducts(reference, [pair.forward.annealing, pair.reverse.annealing], options);
  return describe(reference, pair, found, found.products, isTarget);
}

/* The same, for pairs that were all searched in one pass: `products` are the products of this pair
   only, and `found` carries the settings and whether the list was cut short. */
function describe(reference, pair, found, products, isTarget){
  const rows = products.map(p => {
    const entry = reference.entries[p.entry];
    const target = isTarget(entry);
    return {
      id: entry.id,
      description: entry.description,
      onTarget: target,
      size: p.size,
      forward: {
        ...sitePosition(reference, p.forward),
        mismatches: p.forward.mismatches,
        endMismatches: p.forward.endMismatches,
        mismatchAt: p.forward.mismatchAt,
        alignment: alignment(reference, p.forward, pair.forward.annealing),
      },
      reverse: {
        ...sitePosition(reference, p.reverse),
        mismatches: p.reverse.mismatches,
        endMismatches: p.reverse.endMismatches,
        mismatchAt: p.reverse.mismatchAt,
        alignment: alignment(reference, p.reverse, pair.reverse.annealing),
      },
      mismatches: p.forward.mismatches + p.reverse.mismatches,
      endMismatches: p.forward.endMismatches + p.reverse.endMismatches,
    };
  });
  // The fewer the mismatches, the more likely the product: show the worst case first.
  rows.sort((a, b) => Number(b.onTarget) - Number(a.onTarget) || a.mismatches - b.mismatches
    || a.size - b.size);
  const onTarget = rows.filter(r => r.onTarget);
  const offTarget = rows.filter(r => !r.onTarget);
  return {
    evaluated: true,
    products: rows,
    onTarget,
    offTarget,
    specific: offTarget.length === 0,
    // the off-target product with the fewest mismatches is the one to worry about
    worst: offTarget.length ? offTarget[0] : null,
    truncated: Boolean(found.truncatedPairs?.[pair.index ?? 0] ?? found.truncated),
    sequences: reference.entries.length,
    bases: reference.seq.length,
    referenceName: reference.name || '',
    settings: found.settings,
  };
}

export const NOT_EVALUATED = {
  evaluated: false,
  products: [], onTarget: [], offTarget: [],
  specific: null,
  note: 'Specificity not evaluated: no reference was supplied.',
};

/* Designs a pair that is specific, if one exists.

   The two ends of the expression region are fixed, so the only thing that can be changed is how far
   each primer reaches inwards. Candidate pairs are tried in the order the design conditions put them
   (best first), and the first one that amplifies nothing else is taken. If every candidate amplifies
   something else, the best is returned with `advice`: the region cannot be made specific by changing
   the primer lengths, and a pre-PCR or synthetic DNA should be considered instead. */
export function designSpecificPrimers(region, reference, options = {}){
  const {isTarget = () => false, search = {}, tries = 40, ...settings} = options;
  const s = {...DEFAULTS, ...settings};
  const attempts = [];
  for (const [rangeName, range] of [['preferred', PREFERRED], ['extended', EXTENDED]]){
    const limits = {...s, ...range, ...onlyGiven(settings, range)};
    const forwards = candidates(region, 1, limits).filter(c => !c.failed.length);
    const reverses = candidates(region, -1, limits).filter(c => !c.failed.length);
    const pairs = [];
    for (const forward of forwards){
      for (const reverse of reverses){
        const diff = Math.abs(forward.tm - reverse.tm);
        if (!(diff <= limits.maxTmDiff)) continue;
        pairs.push({forward, reverse, diff, range: rangeName, penalty: forward.penalty + reverse.penalty + diff});
      }
    }
    pairs.sort((a, b) => a.penalty - b.penalty);
    attempts.push(...pairs.slice(0, tries));
    if (pairs.length) break; // the preferred range is enough; do not widen unless it is empty
  }
  if (!attempts.length) return {error: 'no-candidates'};

  /* Every candidate pair is searched in one pass over the reference. Reading the reference is what
     costs the time — with all of Arabidopsis it is tens of megabytes — and the search already keeps
     the pairs apart, so looking at forty pairs costs little more than looking at one. */
  const primers = attempts.flatMap(pair => [pair.forward.annealing, pair.reverse.annealing]);
  const found = findProducts(reference, primers, search);
  const byPair = attempts.map(() => []);
  for (const product of found.products) byPair[product.pair]?.push(product);

  let best = null;
  for (let i = 0; i < attempts.length; i++){
    const pair = {...attempts[i], index: i};
    const specificity = describe(reference, pair, found, byPair[i], isTarget);
    const result = {...attempts[i], specificity};
    if (specificity.specific){
      return graded(result, pair.range === 'preferred' ? 'pass' : 'warning', pair.range, s,
        pair.range === 'preferred' ? [] : ['extended-range']);
    }
    if (!best || specificity.offTarget.length < best.specificity.offTarget.length
      || (specificity.offTarget.length === best.specificity.offTarget.length && result.penalty < best.penalty)){
      best = result;
    }
  }
  const reasons = ['cross-amplification', ...(best.range === 'preferred' ? [] : ['extended-range'])];
  return {
    ...graded(best, 'warning', best.range, s, reasons),
    advice: 'No primer length keeps this region specific against the reference supplied. The ends of '
      + 'the region cannot be moved, so consider a pre-PCR to enrich the template, or synthetic DNA.',
    triedPairs: attempts.length,
  };
}

function onlyGiven(settings, range){
  const out = {};
  for (const key of Object.keys(range)) if (key in settings) out[key] = settings[key];
  return out;
}

function graded(pair, grade, range, settings, reasons){
  return {
    ...pair,
    grade: GRADES[grade],
    orderable: grade !== 'fail',
    range,
    reasons,
    ok: grade === 'pass',
    settings,
  };
}

/* A row per product, in the order the specification asks for, ready for a table or a CSV. */
export function specificityRows(targetId, specificity){
  if (!specificity?.evaluated) return [];
  return specificity.products.map(p => ({
    target: targetId,
    reference: p.id,
    forwardPosition: `${p.forward.from}–${p.forward.to} (${p.forward.strand})`,
    reversePosition: `${p.reverse.from}–${p.reverse.to} (${p.reverse.strand})`,
    forwardMismatches: p.forward.mismatches,
    reverseMismatches: p.reverse.mismatches,
    endMismatches: p.endMismatches,
    size: p.size,
    kind: p.onTarget ? 'on-target' : 'off-target',
    risk: p.onTarget ? '' : p.mismatches === 0 ? 'high' : p.endMismatches === 0 ? 'medium' : 'low',
  }));
}

/* ---------- one target, start to finish ---------- */

/* One target, start to finish: the region, the primers, the cross-amplification check and the
   expression template. This is the piece a screen or a script calls.

   It sits above cellfree.js (the design itself) and specificity.js (the search against a reference),
   so that neither of those has to know about the other. */

// The grade of the whole result is the worst of the parts.
const worst = (...grades) => grades.includes(GRADES.fail) ? GRADES.fail
  : grades.includes(GRADES.warning) ? GRADES.warning : GRADES.pass;

/* `reference` is what encodeReference() or referenceBuilder().finish() returns, or null.
   `targetId` names the sequence in the reference that is the intended template; without it, nothing
   in the reference counts as on-target and every product is reported as cross-amplification. */
export function designTarget(cds, options = {}){
  const {
    region: regionOptions = {}, condition = 'A', system = WHEAT_GERM_SPLIT_PCR,
    forward = null, reverse = null,
    reference = null, targetId = null, isTarget = null, search = {}, id = null,
    ...settings
  } = options;

  /* The intended template. A reference of transcripts names them AT3G04120.1 while the sequence to
     express may be headed with the gene AT3G04120 or with another transcript of it, so everything up
     to the first dot is compared: every transcript of the target gene counts as the target, and
     anything else that amplifies is cross-amplification. */
  const gene = id => String(id).split('.')[0];
  const target = isTarget || (entry => Boolean(targetId) && gene(entry.id) === gene(targetId));

  if (forward || reverse){
    const manual = manualPrimers(cds,
      {forward, reverse, region: regionOptions, condition, system, ...settings});
    if (manual.error) return manual;
    const specificity = reference && !manual.problems.length
      ? crossAmplification(reference, manual, search, target)
      : {...NOT_EVALUATED, ...(reference ? {note: 'Specificity not evaluated: the primers do not fit the region.'} : {})};
    return {
      ...manual,
      id: id || targetId || 'target',
      forwardPrimer: manual.forward,
      reversePrimer: manual.reverse,
      specificity,
      grade: worst(manual.grade, specificity.evaluated && !specificity.specific ? GRADES.warning : GRADES.pass),
      orderable: manual.orderable,
      universalReverse: system.universalReverse[condition],
      warning: WARNING,
    };
  }

  const region = selectRegion(cds, regionOptions);
  if (region.error) return {error: region.error, info: region.info};

  // With a reference, the lengths are chosen so that nothing else is amplified, if that is possible.
  const primers = reference
    ? designSpecificPrimers(region, reference, {...settings, system, search, isTarget: target})
    : designPrimers(region, {...settings, system});
  if (primers.error) return {error: primers.error, region};
  const specificity = primers.specificity || NOT_EVALUATED;

  const template = expressionTemplate(region, {condition, system});
  if (template.error) return {error: template.error, region, primers};
  const other = expressionTemplate(region, {condition: condition === 'B' ? 'A' : 'B', system});

  return {
    id: id || targetId || 'target',
    region,
    primers,
    forwardPrimer: primers.forward,
    reversePrimer: primers.reverse,
    specificity,
    rows: specificityRows(id || targetId || 'target', specificity),
    template,
    other,
    sameProtein: other.check.protein === template.check.protein,
    grade: primers.grade,
    orderable: primers.orderable,
    advice: primers.advice || null,
    universalReverse: system.universalReverse[condition],
    warning: WARNING,
  };
}
