/**
 * Small CSV reader for contact imports: handles quoted fields, escaped quotes,
 * commas or semicolons as separators, CRLF line endings and a UTF-8 BOM.
 */
export function parseCsv(text: string): string[][] {
  const src = text.replace(/^﻿/, '');
  const firstLine = src.split(/\r?\n/, 1)[0] ?? '';
  const sep = (firstLine.match(/;/g)?.length ?? 0) > (firstLine.match(/,/g)?.length ?? 0) ? ';' : ',';

  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < src.length; i++) {
    const c = src[i]!;
    if (quoted) {
      if (c === '"') {
        if (src[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          quoted = false;
        }
      } else {
        field += c;
      }
      continue;
    }
    if (c === '"' && field === '') quoted = true;
    else if (c === sep) {
      row.push(field);
      field = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && src[i + 1] === '\n') i++;
      row.push(field);
      if (row.some((f) => f.trim())) rows.push(row);
      row = [];
      field = '';
    } else field += c;
  }
  row.push(field);
  if (row.some((f) => f.trim())) rows.push(row);
  return rows.map((r) => r.map((f) => f.trim()));
}

const HEADER_ALIASES: Record<string, string[]> = {
  phone: ['phone', 'phone number', 'phonenumber', 'number', 'mobile', 'mobile number', 'whatsapp', 'whatsapp number', 'contact', 'cell'],
  name: ['name', 'full name', 'fullname', 'contact name', 'customer', 'customer name'],
  firstName: ['first name', 'firstname', 'first'],
  lastName: ['last name', 'lastname', 'last', 'surname'],
  tags: ['tags', 'tag', 'labels', 'label', 'segment'],
  city: ['city', 'town', 'location'],
  notes: ['notes', 'note', 'comment', 'comments'],
};

/** Finds which column holds what, from the header row. */
export function mapHeaders(header: string[]): Partial<Record<keyof typeof HEADER_ALIASES, number>> {
  const out: Partial<Record<keyof typeof HEADER_ALIASES, number>> = {};
  header.forEach((h, i) => {
    const key = h.toLowerCase().replace(/[_-]+/g, ' ').replace(/\s+/g, ' ').trim();
    for (const [field, aliases] of Object.entries(HEADER_ALIASES)) {
      if (out[field as keyof typeof HEADER_ALIASES] === undefined && aliases.includes(key)) {
        out[field as keyof typeof HEADER_ALIASES] = i;
      }
    }
  });
  return out;
}
