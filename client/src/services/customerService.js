import api from './api';

export const customerService = {
  getCustomers: async (params = {}, signal) => {
    const res = await api.get('/customers', { params, signal });
    return res.data;
  },

  getCustomerById: async (id) => {
    const res = await api.get(`/customers/${id}`);
    return res.data;
  },

  createCustomer: async (customerData) => {
    const res = await api.post('/customers', customerData);
    return res.data.customer;
  },

  updateCustomer: async (id, customerData) => {
    const res = await api.put(`/customers/${id}`, customerData);
    return res.data.customer;
  },

  deleteCustomer: async (id, force = false) => {
    const res = await api.delete(`/customers/${id}${force ? '?force=true' : ''}`);
    return res.data;
  },

  bulkDeleteCustomers: async (ids, force = false) => {
    const res = await api.post('/customers/bulk-delete', { ids, force });
    return res.data;
  },
};
