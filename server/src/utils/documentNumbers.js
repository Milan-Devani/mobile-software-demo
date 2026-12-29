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
  const legacy = String(number || '').match(/^#?(\d+)$/);
  if (legacy) return Number(legacy[1]);
  const match = String(number || '').match(/-(\d{4})-(\d+)$/);
  return match && Number(match[1]) === year ? Number(match[2]) : 0;
}

// The existing settings.key primary key makes each issued slot unique across
// workers and restarts. Keep reservations even if a document is later deleted.
export async function reserveDocumentSequence(client, type, year, minimum) {
  if (!client) return minimum;
  for (let sequence = minimum; sequence < minimum + 100; sequence++) {
    const { data, error } = await client.from('settings').insert({
      key: `document-number:${type}:${year}:${sequence}`,
      value: { type, year, sequence },
      description: 'Reserved document sequence; retain to prevent number reuse',
    }).select('key');
    if (!error && data?.length) return sequence;
    if (error?.code !== '23505') throw new Error('Document number storage is unavailable. Refresh and retry.');
  }
  throw new Error('A document number could not be reserved. Please retry.');
}
