import { randomUUID as id } from 'node:crypto';
import { INWARD_CHECKLIST_CONFIG } from '../utils/checklistConstants.js';
import { repairJobRows } from '../db/repairJobRows.js';
import {
  formatDocumentNumber,
  getShopNumberPrefix,
  getYearlyDocumentSequence,
} from '../utils/documentNumbers.js';
import { account, amount, cents, check, finance, manager, pendingOutside, today } from './khataLedger.js';

const names = {
  add: 'Account opened',
  edit: 'Details updated',
  archive: 'Archived',
  restore: 'Restored',
  intake: 'Mobiles received',
  send: 'Sent for outside repair',
  confirm: 'Repair charges confirmed',
  deliver: 'Handed to dealer',
  back: 'Back from partner',
  receive: 'Payment received',
  pay: 'Payment made',
  discount: 'Discount',
  refund: 'Advance refunded',
  offset: 'Balances adjusted',
  reverse: 'Reversal',
};
const clean = (v, length = 255) =>
  String(v ?? '')
    .trim()
    .slice(0, length);
const date = (v) => {
  check(
    /^\d{4}-\d{2}-\d{2}$/.test(v) && !isNaN(Date.parse(v)) && new Date(v).toISOString().startsWith(v),
    'Enter a valid date.',
  );
  return v;
};
const phone = (n) => clean(n, 30).replace(/\D/g, '');
const active = (m) => m.khata && !m.returned_date;
const closed = (job) => ['DELIVERED', 'CANCELLED'].includes(job.status);
const lookup = (list, key) => list.find((row) => row.id === key);
const notes = (value) => clean(value, 1000);

const accessories = ['SIM Card', 'Original Charger', 'Cable', 'Protective Case'];

// Only repair jobs and devices receive private intake details. Keep the ledger's receipt fields separate.
function readIntake(line, technicians, admin) {
  if (!line.intake) return { device: {}, condition: { notes: notes(line.note) } };
  const info = line.intake;
  const technician = info.technician || null;
  if (technician) {
    check(admin && technicians?.some((t) => t.value === technician), 'Choose a current shop technician.');
  }
  const received = info.accessories ?? [];
  check(Array.isArray(received) && received.every((a) => accessories.includes(a)), 'Choose accessories from the list.');
  const checklist = {};
  for (const { key } of INWARD_CHECKLIST_CONFIG) {
    const answer = info.checklist?.[key];
    if (answer === undefined) continue;
    check(answer === 'Yes' || answer === 'No', 'Choose Yes or No for each inspected item.');
    checklist[key] = answer;
  }
  // The print templates also read the two status labels outside the checklist.
  const status = (answer, fault) => answer === 'Yes' ? 'Working' : answer === 'No' ? fault : 'Pending';
  const pin = info.passcode ?? '';
  check(typeof pin === 'string' && pin.length <= 50, 'Passcode must be 50 characters or fewer.');
  return {
    technician,
    accessories: [...new Set(received)],
    device: {
      color: clean(info.color, 50),
      storage_capacity: clean(info.storage, 50),
      operating_system: clean(info.os, 50) || (clean(line.brand).toLowerCase() === 'apple' ? 'iOS' : 'Android'),
      serial_number: clean(info.serial, 100),
      passcode: pin,
      cosmetic_condition: clean(info.cosmetic, 100) || 'Wear And Tear',
    },
    condition: {
      ...checklist,
      checklist,
      screen: status(checklist.screen, 'Broken'),
      charging_port: status(checklist.charging_port, 'Faulty'),
      intake_source: 'DEALER',
      water_damage: info.waterDamage === true,
      notes: [notes(line.note), notes(info.conditionNotes)].filter(Boolean).join('\n'),
    },
  };
}

export function planKhata(store, shop, user, input) {
  const { type, requestId } = input;
  check(Object.hasOwn(names, type), 'Unknown Khata operation.');
  check(
    typeof requestId === 'string' && /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(requestId),
    'A request ID is required.',
  );
  const money = finance(user);
  const admin = manager(user);
  if (!['intake', 'send'].includes(type)) check(money, 'Payment access required.', 403);
  if (['archive', 'restore', 'reverse', 'refund', 'discount', 'offset'].includes(type))
    check(admin, 'Only the owner can make this change.', 403);
  const now = new Date().toISOString();
  const day = date(input.date || today());
  check(day <= today(), 'The transaction date cannot be in the future.');
  const year = Number(day.slice(0, 4));
  const vendorId = type === 'add' ? id() : input.vendorId;
  const original = lookup(store.vendors, vendorId);
  check(type === 'add' || original, 'Dealer not found.', 404);
  const dealer = original
    ? { ...original }
    : {
        id: vendorId,
        vendor_code: 'KH-' + vendorId.slice(0, 12),
        opening_balance: 0,
        created_at: now,
        status: 'ACTIVE',
      };
  check(!original?.shop_id || original.shop_id === shop.id, 'Dealer not found.', 404);
  const revision = dealer.khata?.revision || 0;
  const latestSeq = store.vendor_ledger.reduce(
    (seq, row) => (row.vendor_id === vendorId ? Math.max(seq, row.khata?.seq || 0) : seq),
    0,
  );
  check(
    latestSeq === revision && (input.revision ?? 0) === revision,
    'This account changed. Refresh and check the latest balance.',
    409,
  );
  check(dealer.status !== 'ARCHIVED' || type === 'restore', 'Restore this dealer first.');
  dealer.shop_id = shop.id;
  dealer.updated_at = now;
  dealer.khata = { kind: 'both', ...dealer.khata, revision: revision + 1 };
  const rows = store.vendor_ledger.filter((e) => e.vendor_id === vendorId);
  const devices = store.vendor_mobiles.filter((e) => e.vendor_id === vendorId);
  if (!rows.length && original)
    dealer.khata.carried = Math.round(
      -Number(original.current_balance ?? original.opening_balance ?? 0) * 100,
    );
  const before = account(dealer, rows);
  const inserts = {};
  const updates = {};
  const add = (table, row) => (inserts[table] ||= []).push(row);
  function patch(table, row, values) {
    const fresh = lookup(inserts[table] || [], row.id);
    if (fresh) return Object.assign(fresh, values);
    const changes = (updates[table] ||= []);
    let change = lookup(changes, row.id);
    if (!change) {
      change = { id: row.id, values: {}, expected: {} };
      const keys =
        table === 'repair_jobs'
          ? ['status', 'total_amount', 'paid_amount', 'khata_out_id', 'khata_confirmed', 'updated_at']
          : table === 'vendor_mobiles'
            ? ['current_status', 'updated_at']
            : ['updated_at'];
      for (const key of keys) change.expected[key] = row[key] ?? null;
      changes.push(change);
    }
    Object.assign(change.values, values, { updated_at: now });
  }
  const yearPrefix = getShopNumberPrefix(shop);
  const tag =
    { intake: 'IN', send: 'OUT', back: 'BACK', deliver: 'DEL', pay: 'PAY', receive: 'RCV' }[type] || 'KH';
  const number = [yearPrefix, tag, year, requestId.slice(0, 8).toUpperCase()].join('-');
  const event = {
    type,
    seq: revision + 1,
    number,
    label: names[type],
    receive: 0,
    pay: 0,
    cash: 0,
    side: '',
    targets: [],
    lines: [],
    bills: [],
  };
  const entry = {
    id: requestId,
    vendor_id: vendorId,
    date: day,
    entry_type: 'KHATA_' + type.toUpperCase(),
    description: notes(input.note),
    reference_no: clean(input.reference, 100),
    payment_mode: 'NONE',
    created_by: clean(user.full_name || 'Staff', 100),
    created_at: now,
    khata: event,
  };
  const value = cents(input.amount);
  check(!value || money, 'Only authorized staff can enter payments.', 403);
  function cash(side, signed) {
    check(
      ['CASH', 'UPI', 'BANK_TRANSFER', 'CARD', 'OTHER'].includes(input.method),
      'Choose a payment method.',
    );
    entry.payment_mode = input.method;
    event.side = side;
    event.cash = side === 'receive' ? signed : -signed;
    event[side] -= signed;
  }
  const dueDate = input.dueDate ? date(input.dueDate) : null;
  function bill(side, key, total) {
    event[side] += total;
    event.bills.push({ side, id: key, value: total, dueDate });
  }
  if (type === 'add' || type === 'edit') {
    const mobile = phone(input.mobile);
    const name = clean(input.name);
    check(name && /^\d{7,15}$/.test(mobile), 'Enter the shop name and a valid mobile number.');
    check(
      !store.vendors.some((v) => v.id !== vendorId && phone(v.mobile) === mobile),
      'This mobile already has an account. Choose Both if needed.',
    );
    check(['dealer', 'partner', 'both'].includes(input.kind), 'Select the relationship.');
    Object.assign(dealer, {
      shop_name: name,
      name: clean(input.owner) || name,
      mobile,
      whatsapp: phone(input.whatsapp) || mobile,
      address: notes(input.address),
      notes: notes(input.note),
    });
    dealer.khata.kind = input.kind;
    if (type === 'add' && value) {
      check(admin, 'Only the owner can enter opening balances.', 403);
      check(['receive', 'pay'].includes(input.side), 'Choose who owes the opening balance.');
      bill(input.side, 'opening', value);
    }
    if (dealer.khata.customer) {
      const c = lookup(store.customers, dealer.khata.customer);
      if (c)
        patch('customers', c, {
          full_name: name,
          phone: mobile,
          whatsapp_number: dealer.whatsapp,
          address: dealer.address,
        });
    }
  }
  if (type === 'archive' || type === 'restore') {
    check(
      type === 'restore' ||
        (!before.receive &&
          !before.pay &&
          !devices.some(
            (m) =>
              active(m) ||
              pendingOutside(m) ||
              (!m.khata && !['RETURNED', 'CANCELLED', 'COMPLETED'].includes(m.current_status)),
          )),
      'Settle both balances and return all devices first.',
    );
    dealer.status = type === 'archive' ? 'ARCHIVED' : 'ACTIVE';
  }
  if (type === 'receive' || type === 'pay' || type === 'discount' || type === 'refund') {
    check(value > 0, 'Enter an amount greater than zero.');
    const side = ['receive', 'pay'].includes(type) ? type : input.side;
    check(['receive', 'pay'].includes(side), 'Select a balance.');
    event.side = side;
    if (type === 'discount' || type === 'refund') check(entry.description, 'Enter a reason.');
    if (type === 'discount') {
      check(value <= before[side], 'Discount exceeds the balance.');
      event[side] = -value;
    } else if (type === 'refund') {
      check(value <= -before[side], 'Refund exceeds the available advance.');
      cash(side, -value);
    } else {
      check(value <= before[side] || input.allowAdvance === true, 'Confirm the extra amount as an advance.');
      cash(side, value);
    }
    if (input.targets?.length) {
      check(
        Array.isArray(input.targets) &&
          input.targets.every((key) =>
            before.bills.some((b) => b.id === key && b.side === side && b.due > 0),
          ),
        'Select only unpaid bills.',
      );
      event.targets = [...new Set(input.targets)];
    }
  }
  if (type === 'offset') {
    check(
      entry.description && value > 0 && value <= Math.min(before.receive, before.pay),
      'Enter a reason and an amount within both balances.',
    );
    event.receive = event.pay = -value;
  }
  if (type === 'reverse') {
    const prev = lookup(before.history, input.entryId);
    check(
      entry.description &&
        prev &&
        !prev.reversed &&
        !prev.reverses &&
        (prev.cash || ['offset', 'discount'].includes(prev.type)),
      'Choose an unreversed payment and give a reason.',
    );
    Object.assign(event, {
      reverses: prev.id,
      receive: -prev.receive,
      pay: -prev.pay,
      cash: -prev.cash,
      side: prev.side,
      label: 'Reversal of ' + prev.number,
    });
    if (prev.cash) {
      event.receive = prev.side === 'receive' ? prev.cash : 0;
      event.pay = prev.side === 'pay' ? -prev.cash : 0;
    }
    entry.payment_mode = prev.method;
  }
  const batch = ['intake', 'send', 'back', 'confirm', 'deliver'].includes(type);
  const jobs = new Map(store.repair_jobs.map((j) => [j.id, j]));
  const allMobiles = new Map(devices.filter((m) => m.khata).map((m) => [m.id, m]));
  if (batch) {
    const lines = input.lines;
    check(Array.isArray(lines) && lines.length && lines.length <= 50, 'Select between 1 and 50 mobiles.');
    if (type !== 'intake')
      check(new Set(lines.map((l) => l.id)).size === lines.length, 'A mobile can only be selected once.');
    check(!value || type !== 'confirm', 'Record a payment separately.');
    const txn = {
      id: id(),
      vendor_id: vendorId,
      txn_number: number,
      txn_date: day,
      txn_type: 'KHATA_' + type.toUpperCase(),
      total_mobiles: lines.length,
      notes: entry.description,
      paid_amount: amount(value),
      created_by: entry.created_by,
      created_at: now,
      updated_at: now,
    };
    entry.txn_id = txn.id;
    add('vendor_transactions', txn);
    let highest = 0;
    const jobYear = new Date().getFullYear();
    if (type === 'intake') {
      check(dealer.khata.kind !== 'partner', 'Choose a dealer or change the account to Both.');
      if (!dealer.khata.customer || !lookup(store.customers, dealer.khata.customer)) {
        dealer.khata.customer = id();
        add('customers', {
          id: dealer.khata.customer,
          shop_id: shop.id,
          customer_code: 'DL-' + vendorId.slice(0, 12),
          full_name: dealer.shop_name || dealer.name,
          phone: dealer.mobile,
          whatsapp_number: dealer.whatsapp || dealer.mobile,
          user_type: 'Dealer',
          address: dealer.address || '',
          created_at: now,
          updated_at: now,
        });
      }
      for (const j of store.numberingJobs || store.repair_jobs)
        highest = Math.max(highest, getYearlyDocumentSequence(j.job_number, jobYear));
      for (const r of store.recycle_bin || [])
        highest = Math.max(highest, getYearlyDocumentSequence(r.data?.job?.job_number, jobYear));
    }
    for (const l of lines) {
      let job, mobile;
      if (type === 'intake' || type === 'send') {
        const incoming = type === 'intake';
        if (input.expected)
          check(date(input.expected) >= day, 'Expected return cannot be before the transaction date.');
        const estimate = cents(l.estimate);
        check(!estimate || money, 'Only authorized staff can enter an estimate.', 403);
        if (incoming) {
          const intake = readIntake(l, store.technicians, admin);
          const device = {
            ...intake.device,
            id: id(),
            customer_id: dealer.khata.customer,
            brand: clean(l.brand, 100),
            model: clean(l.model, 150),
            imei: clean(l.imei, 50),
            created_at: now,
            updated_at: now,
          };
          check(
            device.brand && device.model && clean(l.issue),
            'Enter brand, model and problem for each device.',
          );
          check(
            !device.imei ||
              ![...store.vendor_mobiles, ...(inserts.vendor_mobiles || [])].some(
                (m) => m.khata?.side === 'receive' && active(m) && m.imei === device.imei,
              ),
            'This IMEI is already with us.',
          );
          add('devices', device);
          const { newJob, history, tests } = repairJobRows({
            shop,
            userId: user.id,
            jobNumber: formatDocumentNumber(shop, 'job', jobYear, ++highest),
            jobData: {
              customer_id: device.customer_id,
              device_id: device.id,
              customer_complaint: notes(l.issue),
              assigned_technician_id: intake.technician,
              device_condition: intake.condition,
              accessories_received: intake.accessories,
            },
          });
          job = { ...newJob, khata_vendor_id: vendorId, tax_rate: 0 };
          jobs.set(job.id, job);
          add('repair_jobs', job);
          add('job_status_history', history);
          tests.forEach((t) => add('repair_tests', t));
        } else {
          job = jobs.get(l.id);
          check(dealer.khata.kind !== 'dealer', 'Choose a repair partner.');
          check(
            job &&
              !closed(job) &&
              job.status !== 'REJECTED' &&
              !job.khata_out_id &&
              !store.vendor_mobiles.some((m) => m.repair_job_id === job.id && pendingOutside(m)),
            'Select an active job that is currently in your shop.',
          );
        }
        const device = lookup(inserts.devices || [], job.device_id) || lookup(store.devices, job.device_id);
        check(device, 'Device details missing.');
        mobile = {
          id: id(),
          vendor_id: vendorId,
          transaction_id: txn.id,
          ...(incoming
            ? { job_id: job.id, received_date: day }
            : { repair_job_id: job.id, send_txn_id: txn.id, sent_date: day }),
          brand: device.brand,
          model: device.model,
          imei: device.imei || '',
          repair_problem: notes(l.issue) || job.customer_complaint,
          notes: notes(l.note),
          flow_type: incoming ? 'VENDOR_JOB_INWARD' : 'SENT_TO_VENDOR',
          direction: incoming ? 'INWARD' : 'OUTWARD',
          expected_return_date: input.expected ? date(input.expected) : null,
          current_status: incoming ? 'RECEIVED' : 'PENDING',
          estimated_cost: amount(estimate),
          created_at: now,
          updated_at: now,
          khata: { side: incoming ? 'receive' : 'pay', batch: number, confirmed: false },
        };
        add('vendor_mobiles', mobile);
        allMobiles.set(mobile.id, mobile);
        if (!incoming) patch('repair_jobs', job, { khata_out_id: mobile.id });
      } else {
        mobile = allMobiles.get(l.id);
        check(mobile && active(mobile), 'This mobile has already been returned or is unavailable.', 409);
        job = jobs.get(mobile.job_id || mobile.repair_job_id);
        check(job && !closed(job), 'Job is already closed.');
        check(
          (type === 'back') === (mobile.khata.side === 'pay'),
          'Choose mobiles in the correct direction.',
        );
        check(
          day >= (mobile.khata.side === 'receive' ? mobile.received_date : mobile.sent_date),
          'Return date cannot be before the receipt.',
        );
      }
      const confirm = type === 'confirm' || (type === 'intake' && input.confirm === true);
      const change = {};
      if (confirm || type === 'back') {
        check(
          money || (type === 'back' && !cents(l.cost)),
          'Only authorized staff can confirm charges.',
          403,
        );
        check(!mobile.khata.confirmed, 'Charges already confirmed.', 409);
        const charge = type === 'intake' ? l.estimate : l.cost;
        check(String(charge ?? '').trim(), 'Enter a final amount, including 0 for a free repair.');
        const cost = cents(charge);
        change.actual_cost = amount(cost);
        change.khata = { ...mobile.khata, confirmed: true };
        bill(mobile.khata.side, mobile.id, cost);
        if (confirm) {
          check(
            job.status === 'REJECTED' || !Number(job.total_amount) || cents(job.total_amount) === cost,
            'Use the job total or update its estimate first.',
          );
          if (job.status === 'REJECTED') check(!cost, 'Return rejected repairs without a charge.');
          patch('repair_jobs', job, {
            khata_confirmed: true,
            total_amount: amount(cost),
            ...(job.status === 'REJECTED'
              ? { subtotal: 0, discount: 0, discount_value: 0, tax_amount: 0 }
              : !Number(job.total_amount)
                ? { subtotal: amount(cost) }
                : {}),
          });
        }
      }
      if (type === 'deliver' || type === 'back') {
        if (type === 'back') {
          check(job.khata_out_id === mobile.id, 'Outside repair link changed. Refresh first.', 409);
          check(
            ['REPAIRED', 'PARTIAL', 'NOT_REPAIRED'].includes(l.result),
            'Select the repair result for each mobile.',
          );
          change.repair_result = l.result;
          patch('repair_jobs', job, { khata_out_id: null });
        } else {
          check(
            mobile.khata.confirmed &&
              !job.khata_out_id &&
              ['READY_FOR_PICKUP', 'REJECTED'].includes(job.status),
            'Select confirmed jobs that are ready or rejected and back in the workshop.',
          );
          check(input.handover === true, 'Confirm the dealer has checked and accepted the selected devices.');
          patch('repair_jobs', job, {
            status: job.status === 'REJECTED' ? 'CANCELLED' : 'DELIVERED',
            customer_tested_device: true,
            customer_acceptance_confirmed: true,
            delivered_at: now,
            delivered_by_user_id: user.id,
            delivery_notes: entry.description,
          });
        }
        Object.assign(change, { returned_date: day, return_txn_id: txn.id, current_status: 'RETURNED' });
      }
      if (Object.keys(change).length) {
        patch('vendor_mobiles', mobile, change);
        mobile = { ...mobile, ...change };
        allMobiles.set(mobile.id, mobile);
      }
      event.lines.push({
        id: mobile.id,
        job: job.job_number,
        brand: mobile.brand,
        model: mobile.model,
        imei: mobile.imei,
        issue: mobile.repair_problem,
        estimate: mobile.estimated_cost,
        charge: mobile.khata.confirmed ? mobile.actual_cost : null,
        result: change.repair_result,
      });
      if (type !== 'intake')
        add('job_status_history', {
          id: id(),
          job_id: job.id,
          from_status: job.status,
          to_status:
            type === 'deliver' ? (job.status === 'REJECTED' ? 'CANCELLED' : 'DELIVERED') : job.status,
          action_title: event.label,
          notes: [dealer.shop_name || dealer.name, number, entry.description].filter(Boolean).join(' · '),
          performed_by_user_id: user.id,
          created_at: now,
        });
    }
    if (value) {
      event.targets = event.lines.map((l) => l.id);
      cash(['intake', 'deliver'].includes(type) ? 'receive' : 'pay', value);
    }
    txn.total_actual_cost = amount(event.bills.reduce((s, b) => s + b.value, 0));
    txn.total_estimated_cost = amount(event.lines.reduce((s, l) => s + cents(l.estimate), 0));
  }

  const net = event.pay - event.receive;
  entry.credit = amount(Math.max(0, net));
  entry.debit = amount(Math.max(0, -net));
  entry.amount = amount(Math.max(Math.abs(event.receive), Math.abs(event.pay)));
  if (event.cash)
    add('vendor_payments', {
      id: id(),
      vendor_id: vendorId,
      voucher_no: number,
      date: day,
      payment_type: event.cash > 0 ? 'PAYMENT_FROM_VENDOR' : 'PAYMENT_TO_VENDOR',
      amount: amount(Math.abs(event.cash)),
      reference_no: entry.reference_no,
      payment_mode: entry.payment_mode,
      notes: entry.description,
      created_by: entry.created_by,
      created_at: now,
    });
  const after = account(dealer, [...rows, entry]);
  check(Math.abs(after.pay - after.receive) < 1e12, 'Balance exceeds the supported amount.');
  dealer.current_balance = entry.running_balance = amount(after.pay - after.receive);
  add('vendor_ledger', entry);
  for (const b of after.bills) {
    const m = allMobiles.get(b.id);
    if (!m) continue;
    const status = b.due === 0 ? 'PAID' : b.due === b.value ? 'PENDING' : 'PARTIAL';
    if (m.payment_status !== status || cents(m.remaining_balance) !== b.due) {
      patch('vendor_mobiles', m, { payment_status: status, remaining_balance: amount(b.due) });
    }
    if (b.side !== 'receive') continue;
    const job = jobs.get(m.job_id);
    check(job, 'A linked dealer job is missing. Check the recycle bin first.', 409);
    const paid = amount(b.value - b.due);
    if (type === 'deliver' && event.lines.some((line) => line.id === m.id) && b.due > 0) {
      check(money && input.credit === true, 'Authorize delivery with a pending balance before handing over.');
      patch('repair_jobs', job, { payment_remaining_authorized: true });
    }
    const jobStatus = status === 'PENDING' ? 'UNPAID' : status;
    if (
      Number(job.paid_amount) !== paid ||
      Number(job.balance_due) !== amount(b.due) ||
      job.payment_status !== jobStatus
    ) {
      patch('repair_jobs', job, { paid_amount: paid, balance_due: amount(b.due), payment_status: jobStatus });
    }
  }
  if (!original) add('vendors', dealer);
  else {
    const values = {
      khata: dealer.khata,
      current_balance: dealer.current_balance,
      shop_id: shop.id,
      status: dealer.status,
      updated_at: now,
    };
    if (type === 'edit')
      for (const k of ['shop_name', 'mobile', 'whatsapp', 'address', 'name', 'notes']) values[k] = dealer[k];
    updates.vendors = [
      {
        id: dealer.id,
        values,
        expected: { khata: original.khata ?? null, updated_at: original.updated_at ?? null },
      },
    ];
  }
  return { shopId: shop.id, vendorId, requestId, inserts, updates };
}
