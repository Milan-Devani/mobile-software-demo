import api from './api';

export const expenseService = {
  getEntries: async (params = {}) => {
    const res = await api.get('/expenses', { params });
    return res.data;
  },

  getAllEntries: async (filters = {}) => {
    const params = { ...filters, page: 1, limit: 2000, all: true };
    const first = await expenseService.getEntries(params);
    const entries = [...(first.entries || [])];
    const total = first.total ?? entries.length;
    // Support a frontend deployed before the server's full-export option.
    if (entries.length < total) {
      const limit = Number(first.limit) || entries.length;
      if (!limit || entries.length !== limit) throw new Error('Incomplete expense export');
      const seen = new Set(entries.map(entry => entry.id));
      for (let page = 2; entries.length < total; page++) {
        const result = await expenseService.getEntries({ ...params, all: undefined, page, limit });
        const rows = result.entries || [];
        if (result.total !== total || !rows.length || rows.some(row => seen.has(row.id))) {
          throw new Error('Expense entries changed during export. Try again.');
        }
        for (const row of rows) seen.add(row.id);
        entries.push(...rows);
      }
      if (entries.length !== total) throw new Error('Incomplete expense export');
    }
    return { ...first, entries };
  },

  createEntry: async (payload) => {
    const res = await api.post('/expenses', payload);
    return res;
  },

  updateEntry: async (id, payload) => {
    const res = await api.put(`/expenses/${id}`, payload);
    return res;
  },

  deleteEntry: async (id) => {
    const res = await api.delete(`/expenses/${id}`);
    return res;
  },

  bulkDeleteEntries: async (ids) => {
    const res = await api.post('/expenses/bulk-delete', { ids });
    return res;
  },
};
