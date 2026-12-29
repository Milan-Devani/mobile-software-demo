import { getShopDetails, getShopLinks, getShopLogo, escapeShopHtml } from './shopProfile.js';

export function renderShopLinksHtml(profile) {
  const links = getShopLinks(profile);
  return links.length ? `<div style="font-size:9px; margin-top:4px;">${links.map(link =>
    `<a href="${escapeShopHtml(link.url)}" style="color:inherit;">${escapeShopHtml(link.label)}: ${escapeShopHtml(link.url)}</a>`
  ).join(' • ')}</div>` : '';
}

export function renderShopBankHtml(details) {
  const fields = [
    ['bank_name', 'Bank'], ['account_name', 'Account holder'], ['account_number', 'Account'],
    ['branch', 'Branch'], ['ifsc', 'IFSC / Routing'], ['upi_id', 'UPI'],
  ].filter(([key]) => typeof details?.[key] === 'string' && details[key].trim());
  return fields.length ? `<div style="font-size:9px;line-height:1.3;">${fields.map(([key, label]) => `${label}: ${escapeShopHtml(details[key])}`).join(' &bull; ')}</div>` : '';
}

export function brandShopEmail(profile, { html = '', text = '', apiUrl = '' } = {}) {
  const shop = getShopDetails(profile);
  let logo = getShopLogo(shop);
  if (logo && !/^(?:https?:|data:image\/)/i.test(logo)) {
    try { logo = new URL(logo, apiUrl).href; } catch { logo = ''; }
  }
  const header = logo ? `<div style="text-align:center;margin:12px auto;"><img src="${escapeShopHtml(logo)}" alt="${escapeShopHtml(shop.name)}" style="max-width:200px;max-height:80px;object-fit:contain;" /></div>` : '';
  const footer = `<div style="font-family:Arial,sans-serif;max-width:600px;margin:16px auto;padding-top:12px;border-top:1px solid #e2e8f0;font-size:12px;color:#475569;">
    <strong>${escapeShopHtml(shop.name)}</strong><br/>${escapeShopHtml(shop.tagline)}<br/>
    ${escapeShopHtml(shop.address)}<br/>${escapeShopHtml(shop.phone)} • ${escapeShopHtml(shop.email)}
    ${renderShopLinksHtml(shop)}</div>`;
  const content = html || `<p>${escapeShopHtml(text).replace(/\n/g, '<br/>')}</p>`;
  const brandedHtml = /<body\b/i.test(content)
    ? content.replace(/(<body\b[^>]*>)/i, match => `${match}${header}`).replace(/<\/body>/i, () => `${footer}</body>`)
    : `${header}${content}${footer}`;
  const links = getShopLinks(shop).filter(link => !text.includes(link.url)).map(link => `${link.label}: ${link.url}`).join('\n');
  return {
    html: brandedHtml,
    text: `${text}\n\n${shop.name}\n${shop.tagline}\n${shop.address}\n${shop.phone} • ${shop.email}${links ? `\n${links}` : ''}`,
  };
}
