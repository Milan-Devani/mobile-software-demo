import axios from 'axios';
import api, { API_BASE_URL } from './api';

// Public intake must work without an employee session. Keep its errors and
// writes separate from the employee API's login redirects and read retries.
const publicApi = axios.create({ baseURL: API_BASE_URL, timeout: 60000 });
publicApi.interceptors.response.use(
  response => response.data.data,
  error => {
    const failure = new Error(error.response?.data?.message || 'We could not confirm your request. Keep this form open and retry, or ask the shop for help.');
    failure.code = error.response?.data?.code;
    return Promise.reject(failure);
  },
);

function locationError(message) {
  return Object.assign(new Error(message), { code: 'INTAKE_LOCATION_REQUIRED' });
}

async function postAtShop(shopId, path, body = {}) {
  if (!window.isSecureContext) throw locationError('Open the shop QR using its HTTPS address so your phone can share its location.');
  if (!navigator.geolocation) throw locationError('This browser cannot share your location. Open the QR in your phone browser and allow precise location.');
  const position = await new Promise((resolve, reject) => navigator.geolocation.getCurrentPosition(resolve, error => {
    reject(locationError(error.code === 1
      ? 'Location permission is required at the shop. Allow precise location in your browser settings, then try again.'
      : 'Your phone could not get a location reading. Turn on location and try again at the counter.'));
  }, { maximumAge: 0, timeout: 15000, enableHighAccuracy: true }));
  const { latitude, longitude, accuracy } = position.coords;
  return publicApi.post(`/intake/${encodeURIComponent(shopId)}${path}`, {
    ...body, location: { latitude, longitude, accuracy, timestamp: position.timestamp },
  });
}

export const repairIntakeService = {
  getStaffShop: async () => (await api.get('/intake/shop')).data.shop,
  getShop: async shopId => (await postAtShop(shopId, '/location')).shop,
  requestCustomerLookup: (shopId, phone, email) => postAtShop(shopId, '/customer-lookup', { phone, email }),
  verifyCustomer: (shopId, token) => postAtShop(shopId, '/customer-verify', { token }),
  submit: async (shopId, details) => (await postAtShop(shopId, '', details)).receipt,
};
