import { AppError } from '../middleware/errorHandler.js';

const clean = (text) => String(text ?? '').trim().replace(/\s+/g, ' ');
const key = (text) => clean(text).toLowerCase();
const modelKey = (text) => key(text).replace(/[\s-]/g, '');

export function modelsOf(part) {
  const names = String(part.compatible_models || part.model_compatibility || '').split(/[,;\n]/);
  return [...new Map(names.map(clean).filter(Boolean).map(m => [modelKey(m), m])).values()];
}

export function inventoryIndex(parts) {
  const choices = new Map();
  for (const p of parts) {
    const category = clean(p.category);
    const brand = clean(p.brand);
    const group = JSON.stringify([key(category), key(brand)]);
    if (!choices.has(group)) choices.set(group, { category, brand, models: new Map() });
    for (const model of modelsOf(p)) choices.get(group).models.set(modelKey(model), model);
  }
  return [...choices.values()].map(({ category, brand, models }) => ({
    category, brand, models: [...models.values()],
  }));
}

// Ranking never hides other parts. A shared item still has a single ID and balance.
export function filterParts(parts, { brand, model, search, deviceModel, deviceBrand }) {
  const wanted = modelKey(model);
  const preferred = modelKey(deviceModel);
  const terms = key(search).split(' ').filter(Boolean);
  const ranked = [];
  for (const part of parts) {
    if (brand && key(part.brand) !== key(brand)) continue;
    const models = modelsOf(part).map(modelKey);
    if (wanted && !models.includes(wanted)) continue;
    if (terms.length) {
      const text = key([part.name, part.part_code, part.part_number, part.sku, part.category, part.brand,
        part.compatible_models, part.model_compatibility, part.serial_number, part.imei,
        part.variant_color, part.variant_quality, ...models].join(' '));
      if (!terms.every(t => text.includes(t))) continue;
    }
    let match;
    if (preferred) {
      const b = modelKey(part.brand);
      const device = modelKey(deviceBrand);
      const aliases = b.split('/').filter(Boolean);
      const deviceBrands = device.split('/').filter(Boolean);
      const sameBrand = !b || !device || aliases.some(v => deviceBrands.includes(v));
      if (sameBrand && models.some(m => m === preferred ||
        aliases.some(v => v + m === preferred) || deviceBrands.some(v => m === v + preferred))) {
        match = 'model';
      } else if (models.includes('universal')) match = 'universal';
    }
    ranked.push(match ? { ...part, compatibility: match } : part);
  }
  const rank = p => p.compatibility === 'model' ? 0 : p.compatibility === 'universal' ? 1 : 2;
  return ranked.sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name));
}

function invalid(message) {
  throw new AppError(message, 400, 'INVALID_PART');
}

export function variantFields(input) {
  const values = {};
  for (const field of ['variant_color', 'variant_quality']) {
    if (input[field] === undefined) continue;
    if (typeof input[field] !== 'string' || clean(input[field]).length > 60) {
      invalid('Enter a color and quality of up to 60 characters each.');
    }
    values[field] = clean(input[field]);
  }
  return values;
}

export function stockBatch(rows, existing) {
  if (!Array.isArray(rows) || !rows.length || rows.length > 50) invalid('Enter 1 to 50 stock items.');
  const identity = p => JSON.stringify([key(p.category), key(p.brand), key(p.name),
    modelsOf(p).map(modelKey).sort(), key(p.variant_color), key(p.variant_quality)]);
  const seen = new Set(existing.filter(p => !p.imei && !p.serial_number).map(identity));
  return rows.map((row, i) => {
    const fail = reason => invalid('Row ' + (i + 1) + ' — ' + reason);
    if (!row || typeof row !== 'object') fail('Enter a stock item.');
    const text = (field, max) => {
      if (typeof row[field] !== 'string' || !clean(row[field]) || clean(row[field]).length > max)
        fail('Check the item name, category, model and warranty.');
      return clean(row[field]);
    };
    const number = (field, price = false) => {
      const value = String(row[field] ?? '').trim();
      if (!(price ? /^\d+(\.\d{1,2})?$/ : /^\d+$/).test(value) || Number(value) >= 10000000)
        fail(price ? 'Check the purchase and selling prices.' : 'Use whole numbers for stock and alerts.');
      return Number(value);
    };
    const part = {
      name: text('name', 200),
      category: text('category', 100),
      brand: clean(row.brand),
      compatible_models: modelsOf({ compatible_models: text('compatible_models', 500) }).join(', '),
      ...variantFields(row),
      purchase_cost: number('purchase_cost', true),
      selling_price: number('selling_price', true),
      stock_quantity: number('stock_quantity'),
      minimum_stock: number('minimum_stock'),
      warranty: text('warranty', 100),
      supplier: '', serial_number: '', imei: '',
    };
    if (part.name.length < 2) fail('Enter an item name with at least two characters.');
    if (part.brand.length > 100 || !part.compatible_models) fail('Check the brand and model.');
    const models = modelsOf(part);
    if (models.length > 1 && models.some(m => key(m) === 'universal')) fail('Use Universal by itself.');
    const id = identity(part);
    if (seen.has(id)) fail('This item already exists or is repeated. Use Adjust for a restock.');
    seen.add(id);
    return part;
  });
}
