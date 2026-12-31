-- Optional demo inventory only. Apply migrations/20261231_inventory_variants.sql first.
-- Run in a demo database. These quantities count as real stock in the app.
-- Existing rows are never updated. A rerun skips the same demo codes and matching variants.
DO $inventory$
DECLARE
  -- For multiple shops, replace NULL with the desired shop UUID in single quotes.
  target_shop uuid := NULL;
  added integer;
BEGIN
  IF target_shop IS NULL THEN
    IF (SELECT count(*) FROM public.shops) <> 1 THEN
      RAISE EXCEPTION 'Create a shop first or set target_shop to the UUID of one existing shop.';
    END IF;
    SELECT id INTO target_shop FROM public.shops;
  ELSIF NOT EXISTS (SELECT 1 FROM public.shops WHERE id = target_shop) THEN
    RAISE EXCEPTION 'The selected shop does not exist.';
  END IF;

  WITH samples(code, category, name, brand, models, color, quality, cost, price, qty, minimum, warranty) AS (
    VALUES
      ('BG01', 'Back Glass', 'Back Glass', 'Apple', 'iPhone 12', 'Black', 'Original', 550, 1100, 5, 2, '15 Days'),
      ('BG02', 'Back Glass', 'Back Glass', 'Apple', 'iPhone 12', 'White', 'Premium', 320, 750, 2, 2, '15 Days'),
      ('BG03', 'Back Glass', 'Back Glass', 'Apple', 'iPhone 13', 'Black', 'Original', 650, 1350, 4, 2, '30 Days'),
      ('BG04', 'Back Glass', 'Back Glass', 'Apple', 'iPhone 13', 'Black', 'Copy', 230, 550, 8, 3, '7 Days'),
      ('BG05', 'Back Glass', 'Back Glass', 'Apple', 'iPhone 14', 'Blue', 'Premium', 700, 1500, 3, 2, '15 Days'),
      ('BG06', 'Back Glass', 'Back Glass', 'Apple', 'iPhone 15', 'Green', 'Original', 1050, 2100, 0, 2, '30 Days'),
      ('BG07', 'Back Glass', 'Back Glass', 'Redmi', 'Note 4', 'Gold', 'Copy', 90, 250, 3, 2, '7 Days'),
      ('BG08', 'Back Glass', 'Back Glass', 'Redmi', 'Note 5', 'Black', 'Premium', 120, 350, 1, 2, '15 Days'),
      ('BG09', 'Back Glass', 'Back Glass', 'Redmi', 'Note 8', 'Blue', 'Original', 240, 550, 10, 3, '30 Days'),
      ('BG10', 'Back Glass', 'Back Glass', 'Redmi', 'Note 9', 'White', 'Premium', 170, 420, 6, 2, '15 Days'),
      ('BT01', 'Battery', 'Replacement Battery', 'Apple', 'iPhone 13', '', 'Premium', 900, 1800, 5, 2, '6 Months'),
      ('BT02', 'Battery', 'Replacement Battery', 'Redmi', 'Note 8', '', 'OEM', 390, 850, 2, 3, '90 Days'),
      ('DS01', 'Display', 'OLED Display', 'Apple', 'iPhone 14', 'Black', 'Original', 6900, 9900, 2, 1, '90 Days'),
      ('DS02', 'Display', 'AMOLED Display', 'Samsung', 'Galaxy A54', 'Black', 'Premium', 3200, 4900, 0, 1, '30 Days'),
      ('CP01', 'Charging Port', 'Charging Board', 'Redmi', 'Note 9', '', 'OEM', 180, 450, 7, 3, '30 Days'),
      ('CP02', 'Charging Port', 'Charging Flex', 'Apple', 'iPhone 12', 'Black', 'Premium', 450, 950, 4, 2, '30 Days'),
      ('AC01', 'Accessories', 'Lightning Cable', 'Apple', 'iPhone 12, iPhone 13, iPhone 14', 'White', 'Premium', 150, 350, 12, 4, '30 Days'),
      ('TL01', 'Tools & Consumables', 'Screen Cleaning Cloth', 'Generic', 'Universal', '', '', 12, 40, 20, 5, 'No Warranty')
  )
  INSERT INTO public.parts (
    shop_id, part_code, category, name, brand, compatible_models, variant_color, variant_quality,
    purchase_cost, selling_price, stock_quantity, minimum_stock, warranty, status
  )
  SELECT target_shop, 'DEMO-INV-' || s.code, s.category, s.name, s.brand, s.models, s.color, s.quality,
         s.cost, s.price, s.qty, s.minimum, s.warranty,
         CASE WHEN s.qty > 0 THEN 'ACTIVE' ELSE 'OUT_OF_STOCK' END
  FROM samples AS s
  WHERE NOT EXISTS (
    SELECT 1 FROM public.parts AS p
    WHERE p.shop_id = target_shop
      AND lower(trim(p.category)) = lower(s.category)
      AND lower(trim(p.brand)) = lower(s.brand)
      AND lower(trim(p.name)) = lower(s.name)
      AND lower(trim(p.compatible_models)) = lower(s.models)
      AND lower(trim(coalesce(p.variant_color, ''))) = lower(s.color)
      AND lower(trim(coalesce(p.variant_quality, ''))) = lower(s.quality)
  )
  ON CONFLICT DO NOTHING;

  GET DIAGNOSTICS added = ROW_COUNT;
  RAISE NOTICE 'Added % demo stock items. Search DEMO-INV- in Parts & Inventory.', added;
END;
$inventory$;
