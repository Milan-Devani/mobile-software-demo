import { StockInput } from './StockInput';
import { useMemo, useRef, useState } from 'react';
import { Copy, History, Plus, Trash2 } from 'lucide-react';
import toast from 'react-hot-toast';
import { Button, SubmitForm } from '../../components/common/Button';
import { Modal } from '../../components/common/Modal';
import { SpatialSelect } from '../../components/common/SpatialSelect';
import { partsService } from '../../services/partsService';
import { MAX_CURRENCY_AMOUNT, MAX_QUANTITY } from '../../utils/numberInput';
import { partLabel, stockChoices, stockSuggestions } from '../../utils/partVariants';

const fieldStyle = 'w-full min-w-0 px-3 py-2 spatial-input rounded-xl text-xs';
const labelStyle = 'block text-xs font-semibold text-[var(--spatial-text-body)] mb-1.5';

export function VariantFilters({ index, category, filters, change, children }) {
  const { brands, models } = stockChoices(index, category, filters.brand);
  return (
    <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4 items-center">
      {children}
      <SpatialSelect portal searchable value={filters.brand}
        options={[{ value: '', label: 'All brands' }, ...brands]}
        searchPlaceholder="Find a brand" onChange={brand => change({ ...filters, brand, model: '' })} />
      <SpatialSelect portal searchable value={filters.model}
        options={[{ value: '', label: 'All models' }, ...models]}
        searchPlaceholder="Find a model" onChange={model => change({ ...filters, model })} />
      {(filters.brand || filters.model || filters.search) && (
        <Button size="sm" variant="ghost" onClick={() => change({ brand: '', model: '', search: '' })}>
          Clear filters
        </Button>
      )}
    </div>
  );
}

const newRow = key => ({
  key, compatible_models: '', variant_color: '', variant_quality: '',
  stock_quantity: 1, purchase_cost: 0, selling_price: '', minimum_stock: 2, warranty: '15 Days',
});

export function StockBatch({ categories, index, initialCategory, initialBrand, onClose, onSaved }) {
  const [category, setCategory] = useState(initialCategory || '');
  const [brand, setBrand] = useState(initialBrand || '');
  const suggestions = useMemo(() => stockSuggestions(index, brand), [index, brand]);
  const [name, setName] = useState('');
  const nextKey = useRef(1);
  const [rows, setRows] = useState(() => [newRow(0)]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const total = rows.reduce((sum, row) => sum + Number(row.stock_quantity), 0);
  const cost = rows.reduce((sum, row) => sum + Number(row.stock_quantity) * Number(row.purchase_cost), 0);
  const submit = async event => {
    event.preventDefault();
    if (saving) return;
    if (!category) return setError('Choose a category first.');
    setSaving(true);
    setError('');
    try {
      const parts = rows.map(({ key, ...row }) => ({ ...row, name: name.trim() || category, category, brand }));
      const result = await partsService.createStockBatch(parts);
      toast.success(`Added ${result.count} stock items (${total} pieces).`);
      await onSaved();
    } catch (err) {
      setError(err.message || 'Unable to save stock. Check the catalog before trying again.');
    } finally {
      setSaving(false);
    }
  };
  return (
    <Modal isOpen onClose={() => { if (!saving) onClose(); }} maxWidth="max-w-5xl"
      title="Add multiple stock items" subtitle="Use one row per model or variant. To restock an existing item, use Adjust.">
      <SubmitForm onSubmit={submit} className="space-y-4">
        <fieldset disabled={saving} className="space-y-4 min-w-0">
          <div className="grid sm:grid-cols-3 gap-3">
            <div>
              <span className={labelStyle}>Category *</span>
              <SpatialSelect portal searchable value={category} options={categories} onChange={setCategory} placeholder="Choose category" />
            </div>
            <div className="min-w-0">
              <span className={labelStyle}>Brand</span>
              <StockInput name="brand" label="Brand" options={suggestions.brand} value={brand}
                onChange={setBrand} maxLength={100} placeholder="Choose or type a brand" />
            </div>
            <label className="min-w-0">
              <span className={labelStyle}>Item name</span>
              <input className={fieldStyle} value={name} onChange={e => setName(e.target.value)}
                maxLength={200} placeholder={category || 'Uses category name'} />
            </label>
          </div>
          <p className="text-xs text-[var(--spatial-text-muted)]">
            If one part fits several phones, enter their models separated by commas on the same row. Use Universal for all phones.
          </p>
          {rows.map((row, i) => {
            const field = (key, title, props = {}) => {
              const update = value => {
                setRows(prev => prev.map(r => r.key === row.key ? { ...r, [key]: value } : r));
                setError('');
              };
              const id = 'stock-' + row.key + '-' + key;
              return (
                <div className="min-w-0">
                  <label className={labelStyle} htmlFor={id}>{title}</label>
                  {suggestions[key] ? (
                    <StockInput id={id} name={key} label={title} value={row[key]} options={suggestions[key]}
                      onChange={update} {...props} />
                  ) : (
                    <input id={id} className={fieldStyle} value={row[key]} {...props}
                      onChange={event => update(event.target.value)} />
                  )}
                </div>
              );
            };
            const qty = { type: 'number', min: 0, step: 1, max: MAX_QUANTITY, required: true };
            const price = { ...qty, max: MAX_CURRENCY_AMOUNT, step: '0.01' };
            return (
              <div key={row.key} className="p-3 space-y-3 rounded-xl border border-[var(--spatial-border)] bg-[var(--spatial-bg-card-subtle)]">
                <div className="flex items-center justify-between gap-2">
                  <strong className="text-sm">Item {i + 1}</strong>
                  <div className="flex items-center gap-1">
                    <Button size="sm" icon={Copy} variant="ghost" disabled={rows.length >= 50}
                      onClick={() => setRows([...rows, { ...row, key: nextKey.current++ }])}>Duplicate</Button>
                    <Button size="sm" icon={Trash2} variant="ghost" aria-label={'Remove item ' + (i + 1)}
                      disabled={rows.length === 1} onClick={() => setRows(rows.filter(r => r.key !== row.key))} />
                  </div>
                </div>
                <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                  {field('compatible_models', 'Model(s) *', { placeholder: 'e.g. iPhone 13', required: true, maxLength: 500 })}
                  {field('variant_color', 'Color', { placeholder: 'e.g. Black', maxLength: 60 })}
                  {field('variant_quality', 'Quality', { placeholder: 'e.g. Original', maxLength: 60 })}
                  {field('stock_quantity', 'Quantity *', qty)}
                  {field('purchase_cost', 'Purchase ₹ / piece', price)}
                  {field('selling_price', 'Selling ₹ / piece *', price)}
                  {field('minimum_stock', 'Low stock alert', qty)}
                  {field('warranty', 'Warranty', { required: true, maxLength: 100 })}
                </div>
              </div>
            );
          })}
          <Button variant="outline" icon={Plus} disabled={rows.length >= 50} onClick={() => setRows([...rows, newRow(nextKey.current++)])}>
            Add another model
          </Button>
        </fieldset>
        {error && <p role="alert" className="text-sm text-rose-500">{error}</p>}
        <div className="flex flex-wrap justify-between items-center gap-3 pt-3 border-t border-[var(--spatial-border)]">
          <strong className="text-sm">{total} pieces · Purchase total ₹{cost.toLocaleString('en-IN', { maximumFractionDigits: 2 })}</strong>
          <div className="flex gap-2">
            <Button disabled={saving} variant="outline" onClick={onClose}>Cancel</Button>
            <Button type="submit" loadingText="Saving stock…">Save all stock</Button>
          </div>
        </div>
      </SubmitForm>
    </Modal>
  );
}

export function HistoryButton({ part, show }) {
  const open = async () => {
    try {
      show({ part, ...await partsService.stockHistory(part.id) });
    } catch (error) {
      toast.error(error.message || 'Could not load stock history.');
    }
  };
  return (
    <Button size="sm" variant="ghost" icon={History} onClick={open} title="Stock history"
      aria-label={'Stock history for ' + partLabel(part)} />
  );
}

export function StockHistory({ data, onClose }) {
  const labels = { JOB_USAGE: 'Repair', SALE: 'Sale', PURCHASE: 'Restock', ADJUSTMENT: 'Adjustment' };
  return (
    <Modal isOpen onClose={onClose} title="Stock history" subtitle={partLabel(data.part)}>
      <div className="flex justify-between gap-2 text-sm font-semibold pb-3">
        <span>First recorded balance {data.opening}</span><span>Current stock {data.current}</span>
      </div>
      {data.rows.length === 0 && <p className="text-xs text-[var(--spatial-text-muted)]">No stock changes recorded yet.</p>}
      {data.rows.map(m => (
        <div key={m.id} className="border-t border-[var(--spatial-border)] py-3 text-xs">
          <div className="flex flex-wrap justify-between gap-2">
            <strong>{labels[m.movement_type] || m.movement_type}</strong>
            <span>{m.previous_stock} → {m.new_stock} pcs</span>
          </div>
          <p className="text-[var(--spatial-text-muted)] mt-1 break-words">
            {[new Date(m.created_at).toLocaleString('en-IN'), m.reference_number, m.notes].filter(Boolean).join(' · ')}
          </p>
        </div>
      ))}
    </Modal>
  );
}
