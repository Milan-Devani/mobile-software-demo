import { AppError } from './errorHandler.js';

// Mobotech mobile care, G-119 Central Bazar. Google Maps CID 6737188469515781907.
const shopLocations = new Map([
  ['a0000000-0000-0000-0000-000000000001', { latitude: 21.210229, longitude: 72.8497953, radius: 50 }],
]);
const radians = degrees => degrees * Math.PI / 180;

export function requireIntakeLocation(req, res, next) {
  const shop = shopLocations.get(req.params.shopId);
  if (!shop) return next(new AppError('This QR has no configured shop location. Please ask the shop for help.', 403, 'INTAKE_LOCATION_UNAVAILABLE'));
  const { latitude, longitude, accuracy, timestamp } = req.body?.location || {};
  const now = Date.now();
  if (![latitude, longitude, accuracy, timestamp].every(Number.isFinite) ||
      Math.abs(latitude) > 90 || Math.abs(longitude) > 180 || accuracy < 0 || timestamp > now + 30000 || timestamp < now - 120000) {
    return next(new AppError('A fresh location reading is required. Allow precise location at the shop and try again.', 403, 'INTAKE_LOCATION_REQUIRED'));
  }
  const a = Math.sin(radians(latitude - shop.latitude) / 2) ** 2 +
    Math.cos(radians(shop.latitude)) * Math.cos(radians(latitude)) * Math.sin(radians(longitude - shop.longitude) / 2) ** 2;
  const distance = 2 * 6371000 * Math.asin(Math.sqrt(Math.min(1, a)));
  if (distance - accuracy > shop.radius) {
    return next(new AppError('This repair QR only works at the shop. Go to the Mobotech counter at G-119, Central Bazar, and try again.', 403, 'INTAKE_LOCATION_OUTSIDE'));
  }
  if (distance + accuracy > shop.radius) {
    return next(new AppError('Your location is too approximate to confirm you are at the shop. Enable precise location and try again near the counter.', 403, 'INTAKE_LOCATION_IMPRECISE'));
  }
  next();
}
