// CSV export of entries (RFC 4180). Pure module.

export const CSV_COLUMNS = [
  'local_date', 'eaten_at', 'slot', 'place', 'portion', 'description',
  'kcal', 'protein_g', 'source', 'confidence', 'library_name', 'items', 'assumptions', 'id',
];

export function csvCell(v) {
  if (v == null) return '';
  const s = String(v);
  return /[",\r\n]/.test(s) || /^\s|\s$/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** CSV text with a header row, CRLF line endings and a UTF-8 BOM so Excel reads accents. */
export function entriesToCsv(entries, { bom = true } = {}) {
  const rows = [CSV_COLUMNS.join(',')];
  for (const e of entries) {
    const items = (e.items || []).map((it) => `${it.name} (${it.kcal} kcal, ${it.protein_g} g)`).join('; ');
    rows.push(CSV_COLUMNS.map((c) => csvCell(c === 'items' ? items : e[c])).join(','));
  }
  return (bom ? '﻿' : '') + rows.join('\r\n') + '\r\n';
}
