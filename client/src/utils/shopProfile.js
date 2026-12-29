// Display-only defaults. Keep empty profile fields empty when saving settings.
export const DEMO_SHOP = Object.freeze({
  name: 'Demo Mobile Repair',
  tagline: 'Demo service centre',
  phone: 'Demo number',
  email: 'demo@example.com',
  address: 'Demo address, Example City',
});

export function getShopDetails(profile) {
  const details = { ...profile };
  for (const [field, fallback] of Object.entries(DEMO_SHOP)) {
    details[field] = typeof profile?.[field] === 'string' && profile[field].trim()
      ? profile[field].trim()
      : fallback;
  }
  return details;
}

export function getShopLogo(profile, { dark = false } = {}) {
  const candidates = dark
    ? [profile?.logo_url_dark, profile?.logo_url, profile?.logo]
    : [profile?.logo_url, profile?.logo_url_dark, profile?.logo];
  return candidates.find(value => typeof value === 'string' && value.trim())?.trim() || '';
}

export function isShopImage(value) {
  const text = String(value || '').trim();
  return /^data:image\//i.test(text) || /\/(?:uploads|api\/upload)/i.test(text)
    || /\.(?:png|jpe?g|webp|svg|gif|bmp)(?:[?#]|$)/i.test(text);
}

export function normalizeShopLink(raw, kind = 'website') {
  let value = typeof raw === 'string' ? raw.trim() : '';
  if (!value || isShopImage(value)) return '';
  if (kind === 'instagram' && /^@?[a-z0-9._]+$/i.test(value) && !value.includes('.com')) {
    value = 'https://www.instagram.com/' + value.replace(/^@/, '') + '/';
  }
  if (/^[a-z][a-z0-9+.-]*:/i.test(value) && !/^https?:/i.test(value)) return '';
  if (!/^https?:\/\//i.test(value)) value = 'https://' + value;
  try {
    const url = new URL(value);
    return ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password ? url.href : '';
  } catch { return ''; }
}

export function getInstagramQrSource(profile) {
  return normalizeShopLink(profile?.instagram_url, 'instagram')
    || (typeof profile?.instagram_qr_url === 'string' && profile.instagram_qr_url.trim()) || '';
}

export function getShopLinks(profile) {
  return [
    { label: 'Website', url: normalizeShopLink(profile?.website) },
    { label: 'Instagram', url: normalizeShopLink(profile?.instagram_url, 'instagram') || normalizeShopLink(profile?.instagram_qr_url, 'instagram') },
    { label: 'Facebook', url: normalizeShopLink(profile?.facebook_url) },
  ].filter(link => link.url);
}

export const getShopLinksText = profile => getShopLinks(profile).map(link => link.label + ': ' + link.url).join('\n');

let defaultDocumentIcon;
export function applyShopDocumentBranding(profile) {
  if (typeof document === 'undefined') return;
  const shop = getShopDetails(profile);
  document.title = `${shop.name} — Mobile Repair Management System`;
  document.querySelector('meta[name="description"]')?.setAttribute('content', `${shop.name} — ${shop.tagline}`);
  const icon = document.querySelector('link[rel="icon"]');
  if (icon) {
    defaultDocumentIcon ??= icon.getAttribute('href');
    icon.setAttribute('href', getShopLogo(shop) || defaultDocumentIcon || '');
  }
}
