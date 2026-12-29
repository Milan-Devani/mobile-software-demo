import api from './api';

// Share simultaneous reads within the same login. Finished responses are never cached.
let pendingRead;

export const settingsService = {
  getBranding: async () => {
    const res = await api.get('/settings/branding');
    return res?.data?.shop || res?.shop;
  },
  getSettings: () => {
    const token = localStorage.getItem('token');
    if (pendingRead && pendingRead.token === token) return pendingRead.promise;
    const promise = api.get('/settings').then(res => {
      const data = res?.data || res;
      return { ...data, data };
    }).finally(() => {
      if (pendingRead?.promise === promise) pendingRead = undefined;
    });
    pendingRead = { token, promise };
    return promise;
  },

  updateShopProfile: async (shopData) => {
    const res = await api.put('/settings/profile', shopData);
    pendingRead = undefined;
    return res?.shop || res?.data?.shop || res;
  },

  updateNotifications: async (config) => {
    const res = await api.put('/settings/notifications', config);
    pendingRead = undefined;
    return res?.settings || res?.data?.settings || res;
  },

  uploadImage: async (file) => {
    const formData = new FormData();
    formData.append('file', file);
    const res = await api.post('/upload', formData, {
      headers: { 'Content-Type': 'multipart/form-data' },
    });
    return res?.data || res;
  },

  testEmail: async (email) => {
    const res = await api.post('/settings/test-email', { email });
    return res?.data || res;
  },
};
