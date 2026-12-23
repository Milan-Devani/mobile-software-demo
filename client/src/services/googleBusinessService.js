import api from './api';

export const googleBusinessService = {
  getStatus: async (shopId = null) => {
    const res = await api.get('/google-business/status', {
      params: shopId ? { shopId } : {},
    });
    return res.data;
  },

  getConnectUrl: async (shopId = null) => {
    const res = await api.get('/google-business/oauth/connect', {
      params: {
        clientOrigin: typeof window !== 'undefined' ? window.location.origin : undefined,
        ...(shopId ? { shopId } : {}),
      },
    });
    return res.data;
  },

  getLocations: async (shopId = null) => {
    const res = await api.get('/google-business/locations', {
      params: shopId ? { shopId } : {},
    });
    return res.data;
  },

  selectLocation: async (locationResourceName, shopId = null) => {
    const res = await api.post('/google-business/locations/select', {
      location_resource_name: locationResourceName,
      ...(shopId ? { shopId } : {}),
    });
    return res;
  },

  updateSettings: async (payload, shopId = null) => {
    const res = await api.put('/google-business/settings', {
      ...payload,
      ...(shopId ? { shopId } : {}),
    });
    return res;
  },

  disconnect: async (shopId = null) => {
    const res = await api.post('/google-business/disconnect', shopId ? { shopId } : {});
    return res;
  },

  getReviews: async ({ page = 1, limit = 15, status = 'ALL', rating = 'ALL', search = '', shopId = null } = {}) => {
    const res = await api.get('/google-business/reviews', {
      params: {
        page,
        limit,
        status,
        rating,
        search,
        ...(shopId ? { shopId } : {}),
      },
    });
    return res.data;
  },

  syncNow: async (shopId = null) => {
    const res = await api.post('/google-business/sync', shopId ? { shopId } : {}, {
      timeout: 120000,
      _noRetry: true,
    });
    return res;
  },

  retryReview: async (reviewId, shopId = null) => {
    const res = await api.post(`/google-business/reviews/${reviewId}/retry`, shopId ? { shopId } : {});
    return res;
  },

  regenerateDraft: async (reviewId, shopId = null) => {
    const res = await api.post(`/google-business/reviews/${reviewId}/generate-draft`, shopId ? { shopId } : {});
    return res;
  },

  approveAndPublish: async (reviewId, replyText, shopId = null) => {
    const res = await api.post(`/google-business/reviews/${reviewId}/approve`, {
      reply_text: replyText,
      ...(shopId ? { shopId } : {}),
    });
    return res;
  },
};
