export const actions = {
  add: 'Add dealer',
  edit: 'Edit dealer',
  intake: 'Receive mobiles',
  send: 'Send mobiles',
  confirm: 'Confirm charges',
  deliver: 'Deliver selected',
  back: 'Receive back',
  pay: 'Make payment',
  receive: 'Receive payment',
  discount: 'Give discount',
  refund: 'Refund advance',
  reverse: 'Reverse payment',
  offset: 'Adjust balances',
  archive: 'Archive dealer',
  restore: 'Restore dealer',
};
export const kinds = { dealer: 'Dealer', partner: 'Repair partner', both: 'Both' };
export const options = (map) => Object.entries(map).map(([value, label]) => ({ value, label }));
export const today = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
export const dateLabel = (s) => (s ? s.slice(0, 10).split('-').reverse().join('/') : '—');
export const money = (n) =>
  '₹' + (Number(n || 0) / 100).toLocaleString('en-IN', { maximumFractionDigits: 2 });
export const cents = (n) => Math.round((Number(n) || 0) * 100);
export const sideLabel = (side, n) =>
  n < 0
    ? side === 'receive'
      ? 'Advance held'
      : 'Advance paid'
    : side === 'receive'
      ? 'To receive'
      : 'To pay';
export const balance = (side, n) => sideLabel(side, n) + ' ' + money(Math.abs(n));
export const mobileLabel = (m) => [m.brand, m.model].filter(Boolean).join(' ');
export const status = (m) =>
  m.returned
    ? m.side === 'pay'
      ? 'Back in shop'
      : 'Delivered'
    : m.outside
      ? 'At repair partner'
      : m.status?.replaceAll('_', ' ').toLowerCase() || 'Received';
export const eligible = (m, type) =>
  !m.returned &&
  (type === 'back'
    ? m.side === 'pay'
    : m.side === 'receive' &&
      (type === 'confirm'
        ? !m.confirmed
        : m.confirmed && !m.outside && ['READY_FOR_PICKUP', 'REJECTED'].includes(m.status)));
export const inRange = (date, filter) =>
  (!filter.startDate || date >= filter.startDate) && (!filter.endDate || date <= filter.endDate);
