/** Normalisasi 08..., +62..., 62... menjadi 62...; mengembalikan null jika tidak valid. */
export function normalizePhone(input: string): string | null {
  let p = input.trim().replace(/[\s-]/g, '');
  if (p.startsWith('+')) p = p.slice(1);
  if (p.startsWith('0')) p = '62' + p.slice(1);
  return /^62\d{9,13}$/.test(p) ? p : null;
}
