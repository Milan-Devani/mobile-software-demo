-- Apply once after the existing vendor and repair tables. Safe to re-run.
begin;
-- Some older installs used the basic vendor schema. Keep the existing
-- rows/columns and supply only the additional fields needed by this module.
alter table public.vendors
  add column if not exists shop_id uuid references public.shops(id),
  add column if not exists vendor_code varchar(50),
  add column if not exists shop_name varchar(255),
  add column if not exists whatsapp varchar(50),
  add column if not exists opening_balance numeric(12,2) default 0,
  add column if not exists notes text;
alter table public.vendor_transactions
  add column if not exists txn_number varchar(100),
  add column if not exists txn_date date,
  add column if not exists total_mobiles int,
  add column if not exists total_estimated_cost numeric(12,2),
  add column if not exists total_actual_cost numeric(12,2),
  add column if not exists paid_amount numeric(12,2),
  add column if not exists notes text,
  add column if not exists updated_at timestamptz;
alter table public.vendor_mobiles
  add column if not exists transaction_id uuid references public.vendor_transactions(id),
  add column if not exists send_txn_id uuid references public.vendor_transactions(id),
  add column if not exists return_txn_id uuid references public.vendor_transactions(id),
  add column if not exists job_id uuid references public.repair_jobs(id),
  add column if not exists repair_job_id uuid references public.repair_jobs(id),
  add column if not exists direction varchar(50),
  add column if not exists flow_type varchar(50),
  add column if not exists brand varchar(100),
  add column if not exists model varchar(150),
  add column if not exists repair_problem text,
  add column if not exists estimated_cost numeric(12,2),
  add column if not exists actual_cost numeric(12,2),
  add column if not exists remaining_balance numeric(12,2),
  add column if not exists repair_result varchar(50),
  add column if not exists payment_status varchar(50),
  add column if not exists current_status varchar(50),
  add column if not exists received_date date,
  add column if not exists returned_date date;
alter table public.invoices add column if not exists balance_due numeric(12,2);
alter table public.repair_tests
  add column if not exists test_key varchar(50),
  add column if not exists test_label varchar(100),
  add column if not exists result varchar(30),
  add column if not exists created_at timestamptz,
  add column if not exists updated_at timestamptz;
alter table public.vendors add column if not exists khata jsonb;
alter table public.vendor_mobiles add column if not exists khata jsonb;
alter table public.vendor_ledger add column if not exists khata jsonb;
alter table public.repair_jobs add column if not exists khata_vendor_id uuid references public.vendors(id) on delete restrict;
alter table public.repair_jobs add column if not exists khata_out_id uuid;
alter table public.repair_jobs add column if not exists khata_confirmed boolean;
create unique index if not exists khata_event_seq on public.vendor_ledger(vendor_id, ((khata->>'seq')::bigint)) where khata is not null;
create unique index if not exists khata_outside_once on public.vendor_mobiles(repair_job_id) where khata is not null and returned_date is null and repair_job_id is not null;
create unique index if not exists khata_shop_mobile on public.vendors(shop_id,mobile) where khata is not null;

-- Only the trusted server constructs change sets. One transaction includes the
-- account revision, cash movement, device links, jobs, invoices and receipt.
create or replace function public.commit_khata(plan jsonb)
returns uuid language plpgsql security invoker set search_path = pg_catalog, public as $$
declare
  legacy_balance boolean := exists (select 1 from information_schema.columns where table_schema='public'
    and table_name='invoices' and column_name='balance_amount');
  t text; r jsonb; cols text; actual jsonb; expected jsonb;
  sid uuid := (plan->>'shopId')::uuid;
  vid uuid := (plan->>'vendorId')::uuid;
  rid uuid := (plan->>'requestId')::uuid;
begin
  perform pg_advisory_xact_lock(hashtextextended(sid::text, 0));
  if exists (select 1 from public.vendor_ledger where id=rid) then
    raise exception 'Khata request already saved' using errcode='40001';
  end if;
  -- Return rows reference the new challan. Create its parent before updating the mobiles.
  insert into public.vendor_transactions(id, vendor_id, txn_number, txn_date, txn_type, total_mobiles,
    total_estimated_cost, total_actual_cost, paid_amount, notes, created_by, created_at, updated_at)
  select id, vendor_id, txn_number, txn_date, txn_type, total_mobiles,
    total_estimated_cost, total_actual_cost, paid_amount, notes, created_by, created_at, updated_at
  from jsonb_populate_recordset(null::public.vendor_transactions, plan->'inserts'->'vendor_transactions');
  foreach t in array array['vendors','customers','repair_jobs','vendor_mobiles'] loop
    for r in select value from jsonb_array_elements(plan->'updates'->t) order by value->>'id' loop
      execute format('select to_jsonb(x) from public.%I x where id=$1 for update',t)
        into actual using (r->>'id')::uuid;
      expected := r->'expected';
      if actual is null or not (actual - 'updated_at' @> (expected - 'updated_at'))
        or (actual->>'updated_at')::timestamptz is distinct from (expected->>'updated_at')::timestamptz
        or (t='vendor_mobiles' and (actual->>'vendor_id')::uuid <> vid)
        or (t<>'vendor_mobiles' and coalesce((actual->>'shop_id')::uuid,sid) <> sid) then
        raise exception 'Khata data changed. Refresh first.' using errcode='40001';
      end if;
      select string_agg(quote_ident(key),', ' order by key) into cols from jsonb_object_keys(r->'values') as keys(key);
      execute format('update public.%I set (%s)=(select %s from jsonb_populate_record(null::public.%I,$1)) where id=$2', t,cols,cols,t)
        using r->'values',(r->>'id')::uuid;
      if t='repair_jobs' and (r->'values' ?| array['paid_amount','total_amount','balance_due']) then
        update public.invoices i set total_amount=j.total_amount,paid_amount=j.paid_amount,
          balance_due=j.balance_due,payment_status=j.payment_status
          from public.repair_jobs j where j.id=(r->>'id')::uuid and i.job_id=j.id;
        if legacy_balance then
          update public.invoices set balance_amount=balance_due where job_id=(r->>'id')::uuid;
        end if;
      end if;
    end loop;
  end loop;
  foreach t in array array['vendors','customers','devices','repair_jobs','job_status_history','repair_tests',
        'vendor_mobiles','vendor_payments','vendor_ledger'] loop
    if t='vendor_mobiles' and plan->'inserts' ? t and exists (
      select 1 from information_schema.columns where table_schema='public'
        and table_name='vendor_mobiles' and column_name='chalan_no'
    ) then
      -- Populate the required fields on pre-existing challan layouts.
      plan := jsonb_set(plan, '{inserts,vendor_mobiles}', (
        select jsonb_agg(value || jsonb_build_object(
          'chalan_no',value->'khata'->>'batch','model_name',value->>'model',
          'customer_name',v.shop_name,'customer_phone',coalesce(v.mobile,''),
          'fault_description',value->>'repair_problem'))
        from jsonb_array_elements(plan->'inserts'->t) cross join public.vendors v where v.id=vid
      ));
    end if;
    if t='repair_tests' and plan->'inserts' ? t and exists (
      select 1 from information_schema.columns where table_schema='public'
        and table_name='repair_tests' and column_name='test_type'
    ) then
      plan := jsonb_set(plan, '{inserts,repair_tests}', (
        select jsonb_agg(value || jsonb_build_object(
          'test_type',value->>'test_key','test_name',value->>'test_label','status',value->>'result'))
        from jsonb_array_elements(plan->'inserts'->t)
      ));
    end if;
    -- Group rows with the same supplied columns. Omitted columns retain database defaults.
    for cols in
      select distinct (select string_agg(quote_ident(key),', ' order by key) from jsonb_object_keys(value) as keys(key))
      from jsonb_array_elements(plan->'inserts'->t)
    loop
      execute format('insert into public.%I (%s) select %s from jsonb_populate_recordset(null::public.%I,$1)',t,cols,cols,t)
      using (select jsonb_agg(value) from jsonb_array_elements(plan->'inserts'->t)
             where (select string_agg(quote_ident(key),', ' order by key) from jsonb_object_keys(value) as keys(key))=cols);
    end loop;
  end loop;
  if not exists (select 1 from public.vendor_ledger where id=rid and vendor_id=vid and khata is not null)
    then raise exception 'Missing receipt'; end if;
  return rid;
end $$;
revoke all on function public.commit_khata(jsonb) from public, anon, authenticated;
grant execute on function public.commit_khata(jsonb) to service_role;
notify pgrst, 'reload schema';
commit;
