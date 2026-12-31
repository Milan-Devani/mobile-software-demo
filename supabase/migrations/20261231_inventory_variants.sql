-- Existing part IDs, quantities, compatible models and job references stay intact.
alter table public.parts
  add column if not exists variant_color text,
  add column if not exists variant_quality text;
