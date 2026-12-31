import { AppError } from '../middleware/errorHandler.js';

export function check(condition, message, status = 400) {
  if (!condition) throw new AppError(message, status, 'KHATA_ERROR');
}

// All allocation arithmetic uses integer minor units. Only database money columns use decimals.
export function cents(value = 0) {
  const text = String(value ?? '').trim() || '0';
  check(/^\d{1,10}(\.\d{1,2})?$/.test(text), 'Enter a positive amount with at most two decimal places.');
  return Math.round(Number(text) * 100);
}
export const amount = (n) => n / 100;
export const today = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
export const manager = (user) => ['developer', 'admin'].includes(user.role_id);
export const finance = (user) => manager(user) || user.role_id === 'staff';

export const pendingOutside = (m) =>
  m.repair_job_id && !['RETURNED', 'CANCELLED', 'COMPLETED'].includes(m.current_status) && !m.returned_date;

export function account(vendor, rows) {
  const legacy = rows.filter((e) => !e.khata);
  const opening = legacy.length
    ? legacy.reduce((sum, e) => sum + cents(e.debit) - cents(e.credit), 0)
    : (vendor.khata?.carried ??
      Math.round(
        -Number((!rows.length ? vendor.current_balance : null) ?? vendor.opening_balance ?? 0) * 100,
      ));
  let receive = Math.max(0, opening),
    pay = Math.max(0, -opening);
  const bills = [];
  if (opening)
    bills.push({
      id: 'legacy',
      side: opening > 0 ? 'receive' : 'pay',
      value: Math.abs(opening),
      due: Math.abs(opening),
      date: '',
    });
  const entries = rows.filter((e) => e.khata).sort((a, b) => a.khata.seq - b.khata.seq);
  const reversed = new Set(entries.map((e) => e.khata.reverses).filter(Boolean));
  const credit = { receive: 0, pay: 0 };
  const unpaid = {
    receive: bills.filter((b) => b.side === 'receive'),
    pay: bills.filter((b) => b.side === 'pay'),
  };
  function settle(side, payment, targets = []) {
    if (payment < 0) {
      credit[side] += payment;
      return;
    }
    let left = credit[side] + payment;
    const apply = (bill) => {
      const used = Math.min(Math.max(0, left), bill.due);
      bill.due -= used;
      left -= used;
    };
    if (targets.length) for (const bill of unpaid[side]) if (targets.includes(bill.id)) apply(bill);
    for (const bill of unpaid[side]) {
      if (left <= 0) break;
      apply(bill);
    }
    unpaid[side] = unpaid[side].filter((b) => b.due > 0);
    credit[side] = left;
  }
  const history = entries.map((row) => {
    const k = row.khata;
    receive += k.receive;
    pay += k.pay;
    // Reversing a payment on a handover or intake keeps its charges and device history.
    // Replay in posting order so a later backdated bill cannot take a prior payment.
    for (const bill of k.bills || []) {
      const item = { ...bill, date: row.date, due: bill.value };
      bills.push(item);
      unpaid[item.side].push(item);
    }
    for (const side of new Set((k.bills || []).map((b) => b.side))) {
      unpaid[side].sort((a, b) => a.date.localeCompare(b.date));
      if (credit[side] > 0) settle(side, 0);
    }
    if (!k.reverses && !reversed.has(row.id)) {
      for (const side of ['receive', 'pay']) {
        // A receipt can contain both a charge and a payment. Allocate the
        // gross payment, not just the signed change to the account balance.
        const charges = (k.bills || []).reduce((sum, b) => sum + (b.side === side ? b.value : 0), 0);
        const value = charges - k[side];
        if (value) settle(side, value, k.targets);
      }
    }
    return {
      ...k,
      id: row.id,
      date: row.date,
      at: row.created_at,
      staff: row.created_by,
      method: row.payment_mode,
      reference: row.reference_no,
      note: row.description,
      reversed: reversed.has(row.id),
      remaining: { receive, pay },
    };
  });
  check(credit.receive >= 0 && credit.pay >= 0, 'Reverse related refunds first.');
  return { receive, pay, bills, history, legacy };
}

// Render a single cash movement for a receipt, even if it paid several jobs.
// Adjustments never enter the cash tracker. Reversals are compensating rows.
export function khataCash(store, shopId) {
  const shops = new Map(
    (store.vendors || []).filter((v) => v.shop_id === shopId).map((v) => [v.id, v.shop_name || v.name]),
  );
  return (store.vendor_ledger || [])
    .filter((row) => row.khata?.cash && shops.has(row.vendor_id))
    .map((row) => ({
      id: 'khata-' + row.id,
      transaction_id: row.khata.number,
      shop_id: shopId,
      entry_type: row.khata.cash > 0 ? 'GOT' : 'GIVE',
      source_type: 'AUTO_KHATA',
      source_id: row.id,
      category: row.khata.side === 'receive' ? 'Dealer receipt' : 'Outside repair',
      amount: amount(Math.abs(row.khata.cash)),
      payment_mode: row.payment_mode,
      reference_no: row.reference_no,
      description: [row.khata.label, shops.get(row.vendor_id), row.description].filter(Boolean).join(' · '),
      customer_name: shops.get(row.vendor_id),
      entry_date: row.date + 'T12:00:00.000Z',
      created_by_name: row.created_by,
      created_at: row.created_at,
      is_auto: true,
      link_path: '/khata?dealer=' + row.vendor_id,
    }));
}
