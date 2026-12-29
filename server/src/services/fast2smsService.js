import axios from 'axios';
import { env } from '../config/env.js';

/**
 * Fast2SMS Official WhatsApp & SMS Messaging Service
 * Documentation: https://www.fast2sms.com/dev/whatsapp
 */

/**
 * Cleans and standardizes an Indian phone number
 * @param {string} phone 
 * @returns {string} 10-digit mobile number
 */
export const cleanIndianPhoneNumber = (phone) => {
  if (!phone) return '';
  const digits = String(phone).replace(/\D/g, '');
  if (digits.length === 12 && digits.startsWith('91')) {
    return digits.slice(2);
  }
  if (digits.length === 11 && digits.startsWith('0')) {
    return digits.slice(1);
  }
  if (digits.length === 10) {
    return digits;
  }
  return digits;
};

/**
 * Sends a WhatsApp message via Fast2SMS API
 * @param {Object} options
 * @param {string} options.phone - Recipient mobile number
 * @param {string} options.message - Text message / body
 * @param {string} [options.messageId] - Fast2SMS pre-approved WhatsApp message_id (if using templates)
 * @param {string} [options.variablesValues] - Pipe-separated values e.g. "Rahul|iPhone 14|8500"
 * @param {string} [options.phoneNumberId] - Registered WABA phone number id (optional)
 * @param {string} [options.mediaUrl] - Public URL to PDF or media file (optional)
 * @param {string} [options.documentFilename] - Filename for PDF e.g. Invoice_INV001.pdf (optional)
 */
export const sendFast2SmsWhatsApp = async ({
  phone,
  message,
  messageId,
  variablesValues,
  phoneNumberId,
  mediaUrl,
  documentFilename,
}) => {
  const cleanPhone = cleanIndianPhoneNumber(phone);
  if (!cleanPhone || cleanPhone.length !== 10) {
    throw new Error(`Invalid Indian phone number: ${phone}. 10 digits required.`);
  }

  const apiKey = env.FAST2SMS_API_KEY;

  // LIVE MODE: When Fast2SMS API Key is provided
  if (apiKey && apiKey.trim()) {
    try {
      const activePhoneId = phoneNumberId || env.FAST2SMS_PHONE_NUMBER_ID || '';

      // If a pre-approved template message_id is provided, use the template route
      if (messageId) {
        const params = new URLSearchParams({
          message_id: messageId,
          numbers: `91${cleanPhone}`,
          variables_values: variablesValues || '',
        });
        if (activePhoneId) {
          params.append('phone_number_id', activePhoneId);
        }
        if (mediaUrl) {
          params.append('media_url', mediaUrl);
          if (documentFilename) {
            params.append('document_filename', documentFilename);
          }
        }

        const response = await axios.get(
          `https://www.fast2sms.com/dev/whatsapp?${params.toString()}`,
          {
            headers: {
              Authorization: apiKey.trim(),
              accept: 'application/json',
            },
            timeout: 10000,
          }
        );

        if (response.data?.return !== true && response.data?.status !== 'success') {
          throw new Error(response.data?.message || 'Fast2SMS rejected the WhatsApp template message.');
        }
        return {
          success: true,
          provider: 'FAST2SMS_WHATSAPP_TEMPLATE',
          data: response.data,
          phone: cleanPhone,
        };
      }

      // If activePhoneId is present, we can also use the WhatsApp Session / Direct route
      if (activePhoneId) {
        const payload = mediaUrl
          ? {
              type: 'document',
              document: {
                link: mediaUrl,
                filename: documentFilename || 'Invoice.pdf',
                caption: message,
              },
            }
          : {
              type: 'text',
              text: {
                text: message,
              },
            };

        const response = await axios.post(
          `https://www.fast2sms.com/dev/whatsapp-session?phone_number_id=${encodeURIComponent(activePhoneId)}&to=91${cleanPhone}`,
          payload,
          {
            headers: {
              Authorization: apiKey.trim(),
              'Content-Type': 'application/json',
              accept: 'application/json',
            },
            timeout: 10000,
          }
        );

        if (response.data?.return !== true && response.data?.status !== 'success') {
          throw new Error(response.data?.message || 'Fast2SMS rejected the WhatsApp session message.');
        }
        return {
          success: true,
          provider: 'FAST2SMS_WHATSAPP_SESSION',
          data: response.data,
          phone: cleanPhone,
        };
      }

      throw new Error('Fast2SMS WhatsApp requires FAST2SMS_PHONE_NUMBER_ID or an approved message template.');
    } catch (err) {
      console.error('❌ Fast2SMS API call error:', err.response?.data || err.message);
      throw new Error(err.response?.data?.message || err.message);
    }
  }

  throw new Error('WhatsApp is not connected and Fast2SMS is not configured.');
};

/**
 * Legacy Fast2SMS SMS Stub (Disabled - kept for backward compatibility so older callers don't throw)
 */
export const sendFast2SmsSms = async ({ phone } = {}) => {
  const cleanPhone = cleanIndianPhoneNumber(phone);
  console.log(`ℹ️ [Fast2SMS] SMS feature is disabled. Message to ${cleanPhone || phone} not dispatched.`);
  return {
    success: false,
    disabled: true,
    provider: 'FAST2SMS_DISABLED',
    message: 'SMS notification feature has been disabled.',
  };
};

/**
 * Quick direct test helper
 */
export const testFast2SmsConnection = async (testPhone, customMessage) => {
  const clean = cleanIndianPhoneNumber(testPhone);
  const { db } = await import('../db/db.js');
  const { getShopDetails } = await import('../utils/shopProfile.js');
  const shop = getShopDetails(await db.shops.getProfile());
  const msg = customMessage || `*${shop.name} - Test Message*\nHello! This is a test verification message from ${shop.name} service portal.`;
  return await sendFast2SmsWhatsApp({ phone: clean, message: msg });
};
