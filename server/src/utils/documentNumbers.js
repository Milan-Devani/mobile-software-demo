// Short ASCII identifiers remain safe in URLs, filenames and printed barcodes.
export function getShopNumberPrefix(shop) {
  const name = typeof shop?.name === 'string' ? shop.name.trim() : '';
  if (!name) return 'demo';
  return name.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase()
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')
    .slice(0, 24).replace(/-+$/g, '') || 'shop';
}

export function formatDocumentNumber(shop, type, year, sequence) {
  const prefix = getShopNumberPrefix(shop);
  return type === 'job'
    ? `${prefix}-${year}-${String(sequence).padStart(4, '0')}`
    : `${prefix}-INV-${year}-${String(sequence).padStart(6, '0')}`;
}

export function getYearlyDocumentSequence(number, year) {
  const match = String(number || '').match(/-(\d{4})-(\d+)$/);
  return match && Number(match[1]) === year ? Number(match[2]) : 0;
}
