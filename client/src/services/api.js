import axios from 'axios';

const rawApiBase = import.meta.env.VITE_API_URL || 'http://localhost:5000/api';
export const API_BASE_URL = rawApiBase.endsWith('/api')
  ? rawApiBase
  : `${rawApiBase.replace(/\/+$/, '')}/api`;

const api = axios.create({
  baseURL: API_BASE_URL,
  timeout: 60000, // 60s to accommodate Render / free-tier container cold starts
  headers: {
    'Content-Type': 'application/json',
  },
});

// Request interceptor to attach JWT token
api.interceptors.request.use(
  (config) => {
    const token = localStorage.getItem('token');
    if (token) {
      config.headers.Authorization = `Bearer ${token}`;
    }
    return config;
  },
  (error) => Promise.reject(error)
);

// Response interceptor for unified error formatting and cold-start auto-retry
api.interceptors.response.use(
  (response) => response.data,
  async (error) => {
    const config = error.config;
    const status = error.response?.status;
    const errorData = error.response?.data;

    // Cold-start / dev-restart auto-retry: If request times out, network resets, or returns 502/503/504
    const isColdStartError =
      error.code === 'ECONNABORTED' ||
      error.code === 'ERR_NETWORK' ||
      status === 502 ||
      status === 503 ||
      status === 504 ||
      error.message?.includes('Network Error');

    const retryCount = config?._retryCount || 0;
    // A timed-out write may already have succeeded. Retrying it without server
    // idempotency support can duplicate a payment, invoice or notification.
    const isSafeRead = ['get', 'head', 'options'].includes(config?.method?.toLowerCase() || 'get');
    if (config && isSafeRead && !config._noRetry && retryCount < 3 && isColdStartError) {
      config._retryCount = retryCount + 1;
      config._retry = true;

      // Smart port failover for local development:
      // If localhost:5000 is down, probe localhost:5050 (or vice versa) and switch baseURL automatically
      const currentBase = api.defaults.baseURL || '';
      if (currentBase.includes('localhost') || currentBase.includes('127.0.0.1')) {
        try {
          const is5000 = currentBase.includes(':5000');
          const is5050 = currentBase.includes(':5050');
          if (is5000 || is5050) {
            const altPort = is5000 ? '5050' : '5000';
            const altUrl = currentBase.replace(/:(5000|5050)/, `:${altPort}`);
            const altHealth = altUrl.replace(/\/api\/?$/, '') + '/health';
            const probe = await fetch(altHealth, { method: 'GET', signal: AbortSignal.timeout(1000) });
            if (probe.ok) {
              api.defaults.baseURL = altUrl;
              config.baseURL = altUrl;
            }
          }
        } catch (_) {}
      }

      // Wait progressively (1s, 2s, 3s) to allow server restart/startup
      await new Promise((resolve) => setTimeout(resolve, 1000 + retryCount * 1000));
      return api(config);
    }

    // Handle token expiration, removed account, or unauthorized access
    if (status === 401 || (status === 403 && errorData?.code === 'AUTH_ACCOUNT_DISABLED')) {
      const isAuthRoute =
        window.location.pathname.startsWith('/login') ||
        window.location.pathname.startsWith('/repair/') ||
        window.location.pathname.startsWith('/review/');
      if (!isAuthRoute) {
        localStorage.removeItem('token');
        localStorage.removeItem('user');
        window.location.href = '/login?expired=true';
      }
    }

    const message =
      (config && !isSafeRead && isColdStartError
        ? 'The server response was interrupted. This change may already have been saved. Refresh and check before trying again.'
        : errorData?.message) ||
      (error.code === 'ECONNABORTED'
        ? 'Server is taking longer to respond while waking up. Please retry in a moment.'
        : error.message || 'An unexpected error occurred. Please try again.');
    const customError = new Error(message);
    customError.status = status;
    customError.code = errorData?.code || 'API_ERROR';
    customError.errors = errorData?.errors || [];

    return Promise.reject(customError);
  }
);

/** Authorization header for the few calls made with fetch() instead of the axios instance. */
export const authHeaders = () => {
  const token = localStorage.getItem('token');
  return token ? { Authorization: `Bearer ${token}` } : {};
};

export default api;
