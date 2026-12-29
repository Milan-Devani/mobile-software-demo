/**
 * Legacy MSG91 SMS Service (Disabled - kept for backward compatibility so older callers don't throw)
 */
export const sendMsg91Sms = async () => {
  return {
    success: false,
    disabled: true,
    provider: 'MSG91_DISABLED',
    message: 'SMS notification feature has been disabled.',
  };
};

