import { account, cents, finance, pendingOutside } from './khataLedger.js';

export function khataView(data, user) {
  const canSee = finance(user);
  const jobs = new Map(data.repair_jobs.map((j) => [j.id, j]));
  const devices = new Map(data.devices.map((d) => [d.id, d]));
  const outside = new Set(data.vendor_mobiles.filter(pendingOutside).map((m) => m.repair_job_id));
  const costs = new Map();
  if (canSee) {
    const prices = new Map((data.parts || []).map((p) => [p.id, p.purchase_cost]));
    const addCost = (id, n) => costs.set(id, (costs.get(id) || 0) + n);
    for (const p of data.repair_job_parts || []) {
      if (jobs.has(p.job_id)) addCost(p.job_id, cents(prices.get(p.part_id)) * Number(p.quantity));
    }
    // Use an estimate only when installed parts are unavailable on that job.
    const installed = new Set(costs.keys());
    const estimates = new Map((data.repair_estimates || []).map((e) => [e.id, e.job_id]));
    for (const p of data.repair_estimate_items || []) {
      const jobId = estimates.get(p.estimate_id);
      if (jobs.has(jobId) && !installed.has(jobId))
        addCost(jobId, cents(prices.get(p.part_id)) * Number(p.quantity));
    }
    for (const m of data.vendor_mobiles) {
      if (m.khata?.side === 'pay' && m.returned_date) addCost(m.repair_job_id, cents(m.actual_cost));
    }
  }
  const dealers = data.vendors
    .map((v) => {
      const book = account(
        v,
        data.vendor_ledger.filter((e) => e.vendor_id === v.id),
      );
      const bills = new Map(book.bills.map((b) => [b.id, b]));
      const mobiles = data.vendor_mobiles
        .filter((m) => m.vendor_id === v.id && m.khata)
        .map((m) => {
          const j = jobs.get(m.job_id || m.repair_job_id);
          const bill = bills.get(m.id);
          return {
            id: m.id,
            ...m.khata,
            jobId: j?.id,
            job: j?.job_number,
            brand: m.brand,
            model: m.model,
            imei: m.imei,
            issue: m.repair_problem,
            note: m.notes,
            date: m.khata.side === 'receive' ? m.received_date : m.sent_date,
            expected: m.expected_return_date,
            returned: m.returned_date,
            outside: outside.has(j?.id),
            status: j?.status,
            result: m.repair_result,
            ...(canSee
              ? {
                  internalCost: costs.get(j?.id) || 0,
                  estimate: Number(m.estimated_cost),
                  charge: Number(m.actual_cost || 0),
                  due: bill?.due,
                  dueDate: bill?.dueDate,
                  total: Number(j?.total_amount || 0),
                }
              : {}),
          };
        })
        .sort((a, b) => b.date.localeCompare(a.date));
      return {
        id: v.id,
        name: v.shop_name || v.name,
        owner: v.name,
        mobile: v.mobile,
        whatsapp: v.whatsapp,
        address: v.address,
        kind: v.khata?.kind || 'both',
        revision: v.khata?.revision || 0,
        archived: v.status === 'ARCHIVED',
        mobiles,
        ...(canSee ? { note: v.notes, ...book } : {}),
      };
    })
    .sort((a, b) => a.name.localeCompare(b.name));
  const available = data.repair_jobs
    .filter(
      (j) =>
        !['CANCELLED', 'DELIVERED', 'REJECTED'].includes(j.status) && !j.khata_out_id && !outside.has(j.id),
    )
    .map((j) => {
      const d = devices.get(j.device_id);
      return {
        id: j.id,
        job: j.job_number,
        brand: d?.brand,
        model: d?.model,
        imei: d?.imei,
        issue: j.customer_complaint,
      };
    });
  return { dealers, available };
}

export function applyPlan(store, plan) {
  for (const [table, rows] of Object.entries(plan.inserts)) {
    const target = (store[table] ||= []);
    const existing = new Set(target.map((r) => r.id));
    for (const row of rows) if (!existing.has(row.id)) target.push(row);
  }
  for (const [table, changes] of Object.entries(plan.updates)) {
    for (const change of changes) {
      const row = store[table]?.find((r) => r.id === change.id);
      if (!row) continue;
      Object.assign(row, change.values);
      if (table === 'repair_jobs' && ('paid_amount' in change.values || 'total_amount' in change.values)) {
        const { total_amount, paid_amount, balance_due, payment_status } = row;
        for (const inv of store.invoices || [])
          if (inv.job_id === row.id)
            Object.assign(inv, { total_amount, paid_amount, balance_due, payment_status });
      }
    }
  }
}
