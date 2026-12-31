import { getSupabase, isSupabaseConfigured } from '../config/supabase.js';
import { getRawLocalDb } from './db.js';
import { AppError } from '../middleware/errorHandler.js';
import { khataView, applyPlan } from '../services/khataProjection.js';
import { check, finance, manager } from '../services/khataLedger.js';
import { planKhata } from '../services/khataService.js';

// Strict, complete reads for money operations. Never calculate a balance on a
// truncated page or silently use demo data when the remote database is unavailable.
const columns = {
  vendors:
    'id,shop_id,shop_name,name,mobile,whatsapp,address,notes,status,opening_balance,current_balance,updated_at,khata',
  vendor_mobiles:
    'id,vendor_id,job_id,repair_job_id,current_status,imei,brand,model,repair_problem,notes,estimated_cost,actual_cost,payment_status,remaining_balance,sent_date,received_date,expected_return_date,returned_date,repair_result,updated_at,khata',
  vendor_ledger: '*',
  repair_estimates: 'id,job_id',
  repair_estimate_items: 'estimate_id,part_id,quantity',
  repair_job_parts: 'job_id,part_id,quantity',
  parts: 'id,purchase_cost',
  repair_jobs:
    'id,shop_id,job_number,device_id,status,total_amount,paid_amount,balance_due,payment_status,customer_complaint,updated_at,khata_vendor_id,khata_out_id,khata_confirmed',
  devices: 'id,brand,model,imei',
  customers: 'id,shop_id,updated_at',
  shops: 'id',
  users: 'id,shop_id,role_id,full_name,is_active',
  recycle_bin: 'entity_type,job_number:data->job->>job_number',
};
async function readTable(client, table, filter = (q) => q, fields = columns[table]) {
  const all = [];
  for (;;) {
    const { data, error, count } = await filter(client.from(table).select(fields, { count: 'exact' }))
      .order('id')
      .range(all.length, all.length + 499);
    if (error || !data || count == null || (!data.length && count > all.length)) {
      if (['42703', 'PGRST204', '42P01'].includes(error?.code))
        throw new AppError('Dealer Khata needs the 20261230_dealer_khata.sql migration.', 409, 'KHATA_SETUP');
      throw new AppError('Unable to load all Khata records. Please retry.', 502, 'KHATA_READ');
    }
    all.push(...data);
    if (!data.length || all.length >= count) return all;
  }
}
async function readRelated(client, table, key, ids) {
  const unique = [...new Set(ids.filter(Boolean))];
  const rows = [];
  for (let i = 0; i < unique.length; i += 80) {
    rows.push(...(await readTable(client, table, (q) => q.in(key, unique.slice(i, i + 80)))));
  }
  return rows;
}

const shopScope = (shops, shop) => (q) =>
  shops.length === 1 && shops[0].id === shop.id
    ? q.or('shop_id.eq.' + shop.id + ',shop_id.is.null')
    : q.eq('shop_id', shop.id);

export async function khataTechnicians(shop) {
  const client = isSupabaseConfigured() && getSupabase();
  const local = !client && getRawLocalDb();
  const users = client
    ? await readTable(client, 'users', shopScope(await readTable(client, 'shops'), shop))
    : (local.users || []).filter((u) => u.shop_id === shop.id || (!u.shop_id && local.shops.length === 1));
  return users
    .filter((u) => u.is_active !== false && ['technician', 'admin'].includes(u.role_id))
    .map((u) => ({ value: u.id, label: u.full_name, badge: u.role_id }));
}

async function remoteShop(client, shop, writing, withCosts) {
  const shops = await readTable(client, 'shops');
  const scope = shopScope(shops, shop);
  const [vendors, repair_jobs, customers, recycle_bin] = await Promise.all([
    readTable(client, 'vendors', scope),
    readTable(client, 'repair_jobs', scope),
    writing ? readTable(client, 'customers', scope) : [],
    writing ? readTable(client, 'recycle_bin') : [],
  ]);
  const numberingJobs =
    writing && shops.length > 1
      ? await readTable(client, 'repair_jobs', (q) => q, 'id,job_number')
      : repair_jobs;
  const vendorIds = vendors.map((v) => v.id);
  const costJobs = withCosts ? repair_jobs.filter((j) => j.khata_vendor_id).map((j) => j.id) : [];
  const [vendor_mobiles, vendor_ledger, devices, repair_job_parts, repair_estimates] = await Promise.all([
    readRelated(client, 'vendor_mobiles', 'vendor_id', vendorIds),
    readRelated(client, 'vendor_ledger', 'vendor_id', vendorIds),
    readRelated(
      client,
      'devices',
      'id',
      repair_jobs
        .filter((j) => !['CANCELLED', 'DELIVERED', 'REJECTED'].includes(j.status))
        .map((j) => j.device_id),
    ),
    readRelated(client, 'repair_job_parts', 'job_id', costJobs),
    readRelated(client, 'repair_estimates', 'job_id', costJobs),
  ]);
  const repair_estimate_items = await readRelated(
    client,
    'repair_estimate_items',
    'estimate_id',
    repair_estimates.map((e) => e.id),
  );
  const parts = await readRelated(
    client,
    'parts',
    'id',
    [...repair_job_parts, ...repair_estimate_items].map((p) => p.part_id),
  );
  return {
    vendors,
    repair_jobs,
    numberingJobs,
    customers,
    recycle_bin,
    shops,
    vendor_mobiles,
    vendor_ledger,
    devices,
    repair_job_parts,
    parts,
    repair_estimates,
    repair_estimate_items,
  };
}

async function readShop(shop, writing = false, withCosts = false) {
  const client = isSupabaseConfigured() && getSupabase();
  const data = client ? await remoteShop(client, shop, writing, withCosts) : getRawLocalDb();
  const belongs = (row) => row.shop_id === shop.id || (!row.shop_id && data.shops.length === 1);
  const vendors = (data.vendors || []).filter(belongs);
  const ids = new Set(vendors.map((v) => v.id));
  const owned = (r) => ids.has(r.vendor_id);
  return {
    vendors,
    repair_estimates: data.repair_estimates,
    repair_estimate_items: data.repair_estimate_items,
    parts: data.parts,
    repair_job_parts: data.repair_job_parts,
    vendor_mobiles: (data.vendor_mobiles || []).filter(owned),
    vendor_ledger: (data.vendor_ledger || []).filter(owned),
    numberingJobs: data.numberingJobs || data.repair_jobs,
    repair_jobs: data.repair_jobs.filter(belongs),
    customers: data.customers.filter(belongs),
    devices: data.devices,
    recycle_bin: client ? (data.recycle_bin || []).map((r) => ({ data: { job: r } })) : data.recycle_bin,
  };
}

export const loadKhata = async (shop, user) => khataView(await readShop(shop, false, finance(user)), user);

export async function saveKhata(shop, user, input) {
  check(input && typeof input === 'object', 'A Khata entry is required.');
  const state = await readShop(shop, true);
  const previous = state.vendor_ledger.find((e) => e.id === input.requestId && e.khata);
  if (previous) {
    check(
      previous.khata.type === input.type && (input.type === 'add' || input.vendorId === previous.vendor_id),
      'Request ID already used.',
      409,
    );
    return { vendorId: previous.vendor_id, entryId: previous.id };
  }
  if (input.type === 'intake' && Array.isArray(input.lines) && input.lines.some((line) => line?.intake?.technician)) {
    check(manager(user), 'Only an administrator can assign a technician.', 403);
    state.technicians = await khataTechnicians(shop);
  }
  const plan = planKhata(state, shop, user, input);
  if (isSupabaseConfigured()) {
    const { data, error } = await getSupabase().rpc('commit_khata', { plan });
    if (error || data !== plan.requestId) {
      if (error?.code === '42501')
        throw new AppError(
          'Dealer Khata requires a Supabase service role key on the server.',
          503,
          'KHATA_SETUP',
        );
      if (error?.code === 'PGRST202')
        throw new AppError('Apply the Dealer Khata migration first.', 409, 'KHATA_SETUP');
      if (['40001', '23505'].includes(error?.code))
        throw new AppError(
          'Account or job changed. Refresh and check before retrying.',
          409,
          'KHATA_CONFLICT',
        );
      throw new AppError(
        'Could not confirm the save. Check Khata history before retrying.',
        502,
        'KHATA_WRITE',
      );
    }
  }
  applyPlan(getRawLocalDb(), plan);
  return { vendorId: plan.vendorId, entryId: plan.requestId };
}
