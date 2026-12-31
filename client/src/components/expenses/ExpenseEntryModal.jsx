import React, { useState, useEffect } from 'react';
import { ArrowUpRight, ArrowDownLeft, Check } from 'lucide-react';
import toast from 'react-hot-toast';
import { Modal } from '../common/Modal';
import { Button, SubmitForm } from '../common/Button';
import { SpatialSelect } from '../common/SpatialSelect';
import { SpatialDatePicker } from '../common/SpatialDatePicker';
import { expenseService } from '../../services/expenseService';
import { limitNumberValue, numberInputProps, MAX_CURRENCY_AMOUNT } from '../../utils/numberInput';

const DEFAULT_GIVE_SUGGESTIONS = [
  'Shop Rent',
  'Shop Maintenance',
  'Nasto',
  'Other Transfer',
  'Electricity / WiFi Bill',
  'Parts / Tools Purchase',
  'Staff Advance',
];

const DEFAULT_GOT_SUGGESTIONS = [
  'Owner Deposit / Opening Cash',
  'Quick Service / Cash',
  'Bank Withdrawal',
  'Scrap / Old Parts Sale',
  'Other Income',
];

const PAYMENT_MODE_OPTIONS = [
  { value: 'CASH', label: 'Cash' },
  { value: 'UPI', label: 'UPI / GPay / PhonePe' },
  { value: 'BANK_TRANSFER', label: 'Bank Transfer / NEFT / IMPS' },
  { value: 'CARD', label: 'Debit / Credit Card' },
  { value: 'OTHER', label: 'Other' },
];

const getTodayIso = () => new Date().toISOString().split('T')[0];

export const ExpenseEntryModal = ({
  isOpen,
  onClose,
  defaultType = 'GIVE',
  editEntry = null,
  suggestions = null,
  onSaved,
}) => {
  const isEdit = Boolean(editEntry?.id);
  const [submitting, setSubmitting] = useState(false);

  const [form, setForm] = useState({
    entry_type: defaultType,
    category: '',
    amount: '',
    payment_mode: 'CASH',
    entry_date: getTodayIso(),
    description: '',
    reference_no: '',
  });

  useEffect(() => {
    if (!isOpen) return;
    if (editEntry) {
      setForm({
        entry_type: editEntry.entry_type || 'GIVE',
        category: editEntry.category || '',
        amount: String(editEntry.amount || ''),
        payment_mode: editEntry.payment_mode || 'CASH',
        entry_date: editEntry.entry_date ? String(editEntry.entry_date).slice(0, 10) : getTodayIso(),
        description: editEntry.description || '',
        reference_no: editEntry.reference_no || '',
      });
    } else {
      setForm({
        entry_type: defaultType || 'GIVE',
        category: '',
        amount: '',
        payment_mode: 'CASH',
        entry_date: getTodayIso(),
        description: '',
        reference_no: '',
      });
    }
  }, [isOpen, defaultType, editEntry]);

  const isGive = form.entry_type === 'GIVE';
  const activeSuggestions = isGive
    ? (suggestions?.give?.length ? suggestions.give : DEFAULT_GIVE_SUGGESTIONS)
    : (suggestions?.got?.length ? suggestions.got : DEFAULT_GOT_SUGGESTIONS);

  const handleSubmit = async (e) => {
    e.preventDefault();
    const cleanCategory = form.category.trim();
    const parsedAmount = parseFloat(form.amount);

    if (cleanCategory.length < 2) {
      toast.error('Please select a suggestion or enter a category / title (min 2 chars).');
      return;
    }
    if (!parsedAmount || Number.isNaN(parsedAmount) || parsedAmount <= 0) {
      toast.error('Please enter a valid positive amount.');
      return;
    }

    try {
      setSubmitting(true);
      const nowTime = new Date().toISOString().split('T')[1];
      const entryDateIso = form.entry_date ? `${form.entry_date}T${nowTime}` : new Date().toISOString();

      const payload = {
        entry_type: form.entry_type,
        category: cleanCategory,
        amount: parsedAmount,
        payment_mode: form.payment_mode,
        entry_date: entryDateIso,
        description: form.description.trim(),
        reference_no: form.reference_no.trim(),
      };

      const res = isEdit
        ? await expenseService.updateEntry(editEntry.id, payload)
        : await expenseService.createEntry(payload);

      toast.success(res.message || 'Entry saved.');
      onSaved?.(res.data?.entry);
      onClose();
    } catch (err) {
      toast.error(err.message || 'Failed to save entry.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title={
        isEdit
          ? `Edit ${isGive ? 'Give Money' : 'Got Money'} Entry`
          : isGive
            ? 'Give Money (Record Expense / Debit)'
            : 'Got Money (Record Income / Credit)'
      }
      subtitle={
        isGive
          ? 'Pick a quick suggestion (Shop Rent, Shop Maintenance, Nasto, Other Transfer) or type custom details'
          : 'Record manual money received (repairs & item sales are auto-added automatically)'
      }
      maxWidth="max-w-lg"
    >
      <SubmitForm onSubmit={handleSubmit} className="space-y-4 text-xs">
        {/* Entry Mode Selector */}
        <div className="grid grid-cols-2 gap-2.5">
          <button
            type="button"
            onClick={() => setForm((prev) => ({ ...prev, entry_type: 'GOT', category: '' }))}
            className={`py-2.5 px-3 rounded-xl font-bold text-xs border flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
              !isGive
                ? 'bg-emerald-500/15 text-emerald-400 border-emerald-500/40 shadow-sm'
                : 'bg-[var(--spatial-bg-card-subtle)] text-[var(--spatial-text-muted)] border-[var(--spatial-border)]'
            }`}
          >
            <ArrowDownLeft className="w-4 h-4" />
            <span>Got Money (Credit)</span>
          </button>

          <button
            type="button"
            onClick={() => setForm((prev) => ({ ...prev, entry_type: 'GIVE', category: '' }))}
            className={`py-2.5 px-3 rounded-xl font-bold text-xs border flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
              isGive
                ? 'bg-rose-500/15 text-rose-400 border-rose-500/40 shadow-sm'
                : 'bg-[var(--spatial-bg-card-subtle)] text-[var(--spatial-text-muted)] border-[var(--spatial-border)]'
            }`}
          >
            <ArrowUpRight className="w-4 h-4" />
            <span>Give Money (Debit)</span>
          </button>
        </div>

        {/* Category / Expense Title Input + Quick Suggestions */}
        <div className="space-y-2">
          <div>
            <label className="block text-[11px] font-bold uppercase text-[var(--spatial-text-muted)] mb-1">
              {isGive ? 'Expense Title / Purpose' : 'Income Source / Title'}{' '}
              <span className="text-rose-500">*</span>
            </label>
            <input
              type="text"
              required
              list="expense-category-suggestions"
              value={form.category}
              onChange={(e) => setForm({ ...form, category: e.target.value })}
              placeholder={
                isGive
                  ? 'e.g. Shop Rent, Shop Maintenance, Nasto, Other Transfer...'
                  : 'e.g. Owner Cash Deposit, Quick Service...'
              }
              className="w-full h-10 px-3.5 spatial-input rounded-xl text-xs sm:text-sm"
            />
            <datalist id="expense-category-suggestions">
              {activeSuggestions.map((item) => (
                <option key={item} value={item} />
              ))}
            </datalist>
          </div>

          <div>
            <span className="block text-[10px] font-semibold uppercase tracking-wider text-[var(--spatial-text-muted)] mb-1.5">
              Quick Suggestions (Tap to Select):
            </span>
            <div className="flex flex-wrap gap-1.5">
              {activeSuggestions.map((label) => {
                const selected = form.category.trim().toLowerCase() === label.toLowerCase();
                return (
                  <button
                    key={label}
                    type="button"
                    onClick={() => setForm((prev) => ({ ...prev, category: label }))}
                    className={`px-2.5 py-1.5 rounded-lg text-[11px] font-semibold border inline-flex items-center gap-1 transition-all cursor-pointer active:scale-95 ${
                      selected
                        ? isGive
                          ? 'bg-rose-500/18 text-rose-300 border-rose-500/50'
                          : 'bg-emerald-500/18 text-emerald-300 border-emerald-500/50'
                        : 'bg-[var(--spatial-bg-card-subtle)] text-[var(--spatial-text-body)] border-[var(--spatial-border)] hover:border-[var(--spatial-border-hover)] hover:text-[var(--spatial-text-title)]'
                    }`}
                  >
                    {selected && <Check className="w-3 h-3" />}
                    <span>{label}</span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        {/* Amount & Date */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className="block text-[11px] font-bold uppercase text-[var(--spatial-text-muted)] mb-1">
              Amount (₹) <span className="text-rose-500">*</span>
            </label>
            <input
              type="number"
              step="0.01"
              required
              autoFocus
              {...numberInputProps({ allowDecimal: true })}
              value={form.amount}
              onChange={(e) =>
                setForm({
                  ...form,
                  amount: limitNumberValue(e.target.value, { min: 0, max: MAX_CURRENCY_AMOUNT }),
                })
              }
              placeholder="0.00"
              className={`w-full h-11 px-3.5 spatial-input rounded-xl text-base font-bold font-mono ${
                isGive ? 'text-rose-400' : 'text-emerald-400'
              }`}
            />
          </div>

          <div>
            <label className="block text-[11px] font-bold uppercase text-[var(--spatial-text-muted)] mb-1">
              Date
            </label>
            <SpatialDatePicker
              value={form.entry_date}
              onChange={(val) => setForm({ ...form, entry_date: val })}
              placeholder="DD/MM/YYYY"
            />
          </div>
        </div>

        {/* Payment Mode & Reference */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div>
            <label className="block text-[11px] font-bold uppercase text-[var(--spatial-text-muted)] mb-1">
              Payment Mode
            </label>
            <SpatialSelect
              value={form.payment_mode}
              onChange={(val) => setForm({ ...form, payment_mode: val })}
              options={PAYMENT_MODE_OPTIONS}
            />
          </div>

          <div>
            <label className="block text-[11px] font-bold uppercase text-[var(--spatial-text-muted)] mb-1">
              Reference / Bill No (Optional)
            </label>
            <input
              type="text"
              value={form.reference_no}
              onChange={(e) => setForm({ ...form, reference_no: e.target.value })}
              placeholder="e.g. UPI ID / Receipt #"
              className="w-full h-10 px-3 spatial-input rounded-xl text-xs font-mono"
            />
          </div>
        </div>

        {/* Notes / Description */}
        <div>
          <label className="block text-[11px] font-bold uppercase text-[var(--spatial-text-muted)] mb-1">
            Notes / Details (Optional)
          </label>
          <textarea
            rows={2}
            value={form.description}
            onChange={(e) => setForm({ ...form, description: e.target.value })}
            placeholder={
              isGive
                ? 'e.g. Paid monthly shop rent to landlord / Tea & snacks for staff'
                : 'e.g. Cash counter top-up'
            }
            className="w-full px-3 py-2 spatial-input rounded-xl text-xs resize-none"
          />
        </div>

        <div className="flex items-center justify-end gap-2 pt-3 border-t border-[var(--spatial-border)]">
          <Button type="button" variant="secondary" size="sm" onClick={onClose}>
            Cancel
          </Button>
          <Button
            loadingText="Saving…"
            type="submit"
            variant="primary"
            size="sm"
            loading={submitting}
            className={
              isGive
                ? '!bg-rose-600 hover:!bg-rose-500 border-rose-500'
                : '!bg-emerald-600 hover:!bg-emerald-500 border-emerald-500'
            }
          >
            {isEdit
              ? 'Update Entry'
              : isGive
                ? 'Save Give Money'
                : 'Save Got Money'}
          </Button>
        </div>
      </SubmitForm>
    </Modal>
  );
};
