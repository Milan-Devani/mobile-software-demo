export function partLabel(part) {
  const name = part.name || '';
  const variant = [part.compatible_models || part.model_compatibility, part.variant_color, part.variant_quality]
    .filter(value => value && !name.toLowerCase().includes(String(value).toLowerCase()));
  return [name, ...variant].join(' · ').slice(0, 200);
}

export function stockChoices(index, category, brand) {
  const key = value => value.trim().toLowerCase().replace(/\s+/g, ' ');
  const unique = values => [...new Map(values.filter(Boolean).map(value => [key(value), value])).values()]
    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  const matches = (a, b) => !b || key(a) === key(b);
  const groups = index.filter(item => matches(item.category, category));
  return {
    brands: unique(groups.map(item => item.brand)),
    models: unique(groups.filter(item => matches(item.brand, brand)).flatMap(item => item.models)),
  };
}

const brands = ['Apple', 'Samsung', 'Redmi', 'Xiaomi', 'OnePlus', 'Google Pixel', 'Motorola', 'Oppo', 'Vivo', 'Realme'];
const qualities = ['Original', 'OEM', 'Premium', 'Copy', 'Refurbished'];
const warranties = ['No Warranty', '7 Days', '15 Days', '30 Days', '60 Days', '90 Days', '6 Months', '1 Year'];

export function stockSuggestions(index, brand) {
  // A model already stocked in one category can be used for other parts too.
  const choices = stockChoices(index, '', brand);
  const unique = values => [...new Map(values.map(value => [value.toLowerCase(), value])).values()];
  return {
    brand: unique([...choices.brands, ...brands]),
    compatible_models: unique([...choices.models, 'Universal']),
    variant_quality: qualities,
    warranty: warranties,
  };
}
