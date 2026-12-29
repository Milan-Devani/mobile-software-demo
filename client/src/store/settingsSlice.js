import { createSlice } from '@reduxjs/toolkit';
import { getShopDetails } from '../utils/shopProfile';

const settingsSlice = createSlice({
  name: 'settings',
  initialState: {
    shop: getShopDetails({
      logo_url: '',
      logo_url_dark: '',
      currency: 'INR',
      currency_symbol: '₹',
      tax_rate: 18,
      warranty_days: 90,
    }),
    notifications: {
      email_enabled: true,
      sms_enabled: false,
      whatsapp_enabled: true,
    },
  },
  reducers: {
    setShopProfile: (state, action) => {
      state.shop = getShopDetails({ ...state.shop, ...action.payload });
    },
    setNotificationSettings: (state, action) => {
      state.notifications = { ...state.notifications, ...action.payload };
    },
  },
});

export const { setShopProfile, setNotificationSettings } = settingsSlice.actions;
export default settingsSlice.reducer;
