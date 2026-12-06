// Check Claude's estimates and round numbers (spec §5.4).
// Pure module: no DOM, no Node APIs.

export const LIMITS = { kcal: 5000, protein_g: 400 };
export const SUM_TOLERANCE = 0.1;
export const CONFIDENCE = ['low', 'medium', 'high'];

export const roundKcal = (n) => Math.round(n / 10) * 10;
export const roundProtein = (n) => Math.round(n);

const num = (x) => typeof x === 'number' && Number.isFinite(x);

/**
 * Validate one estimate. Returns { ok: true, estimate } with rounded numbers
 * (items' sum replaces the totals when they differ by more than 10 %), or
 * { ok: false, error }.
 */
export function validateEstimate(raw) {
  if (!raw || typeof raw !== 'object') return { ok: false, error: 'estimate is not an object' };
  if (!Array.isArray(raw.items) || raw.items.length === 0) return { ok: false, error: 'estimate has no items' };
  const items = [];
  for (const it of raw.items) {
    if (!it || typeof it.name !== 'string' || !it.name.trim() || !num(it.kcal) || !num(it.protein_g) || it.kcal < 0 || it.protein_g < 0) {
      return { ok: false, error: 'estimate has a malformed item' };
    }
    items.push({ name: it.name.trim(), kcal: roundKcal(it.kcal), protein_g: roundProtein(it.protein_g) });
  }
  if (!num(raw.kcal) || !num(raw.protein_g)) return { ok: false, error: 'estimate totals are missing' };

  const sumK = raw.items.reduce((s, it) => s + it.kcal, 0);
  const sumP = raw.items.reduce((s, it) => s + it.protein_g, 0);
  let kcal = raw.kcal;
  let protein_g = raw.protein_g;
  if (differs(kcal, sumK)) kcal = sumK;
  if (differs(protein_g, sumP)) protein_g = sumP;
  kcal = roundKcal(kcal);
  protein_g = roundProtein(protein_g);

  if (kcal < 0 || kcal > LIMITS.kcal) return { ok: false, error: `kcal out of range (${kcal})` };
  if (protein_g < 0 || protein_g > LIMITS.protein_g) return { ok: false, error: `protein out of range (${protein_g} g)` };

  return {
    ok: true,
    estimate: {
      id: raw.id,
      kcal,
      protein_g,
      items,
      confidence: CONFIDENCE.includes(raw.confidence) ? raw.confidence : 'low',
      assumptions: typeof raw.assumptions === 'string' ? raw.assumptions.trim() : '',
      library_name: typeof raw.library_name === 'string' ? raw.library_name.trim() : '',
    },
  };
}

function differs(total, sum) {
  const base = Math.max(Math.abs(total), Math.abs(sum));
  if (base === 0) return false;
  return Math.abs(total - sum) / base > SUM_TOLERANCE;
}

/**
 * Validate Claude's whole output against the requested ids.
 * @param output { estimates: [...] } (structured_output)
 * @param requestedIds ids that were sent
 * @returns {{ byId: Object<string, {ok, estimate?, error?}>, extra: string[] }}
 */
export function validateEstimates(output, requestedIds) {
  const byId = {};
  const extra = [];
  const list = output && Array.isArray(output.estimates) ? output.estimates : null;
  for (const id of requestedIds) byId[id] = { ok: false, error: list ? 'no estimate returned for this meal' : 'Claude returned no estimates' };
  if (!list) return { byId, extra };
  const seen = new Set();
  for (const raw of list) {
    const id = raw && raw.id;
    if (!requestedIds.includes(id)) {
      extra.push(String(id));
      continue;
    }
    if (seen.has(id)) continue; // keep the first one
    seen.add(id);
    byId[id] = validateEstimate(raw);
  }
  return { byId, extra };
}
