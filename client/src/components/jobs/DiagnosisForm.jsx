import { useState } from 'react';
import { Button } from '../common/Button';

// Keep each keystroke inside the form instead of rendering the whole job page.
export const DiagnosisForm = ({ initialValues, onDraftChange, onSubmit, onCancel, isSaving }) => {
  const [form, setForm] = useState(initialValues);
  const updateField = (next) => {
    setForm(next);
    onDraftChange(next);
  };
  return (
    <form onSubmit={(event) => { event.preventDefault(); onSubmit(form); }} className="space-y-4">
      <div>
        <label className="block text-xs font-semibold text-slate-700 uppercase mb-1">
          Discovered Root Cause
        </label>
        <input
          type="text"
          placeholder="e.g. Physical drop impact damaged display flex connector"
          value={form.root_cause}
          onChange={(e) => updateField({ ...form, root_cause: e.target.value })}
          className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg text-xs focus:ring-1 focus:ring-primary-500 focus:outline-none"
        />
      </div>

      <div>
        <label className="block text-xs font-semibold text-slate-700 uppercase mb-1">
          Recommended Solution *
        </label>
        <textarea
          rows={2}
          required
          placeholder="e.g. Replace OLED display assembly and clean USB-C charging port board."
          value={form.recommended_solution}
          onChange={(e) => updateField({ ...form, recommended_solution: e.target.value })}
          className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg text-xs focus:ring-1 focus:ring-primary-500 focus:outline-none"
        />
      </div>

      <div>
        <label className="block text-xs font-semibold text-slate-700 uppercase mb-1">
          Internal Bench Notes (Hidden from customer)
        </label>
        <textarea
          rows={2}
          placeholder="Internal notes for lead technician..."
          value={form.internal_technician_notes}
          onChange={(e) => updateField({ ...form, internal_technician_notes: e.target.value })}
          className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg text-xs focus:ring-1 focus:ring-primary-500 focus:outline-none"
        />
      </div>

      <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-100">
        <Button variant="outline" size="sm" onClick={onCancel}>
          Cancel
        </Button>
        <Button type="submit" size="sm" loading={isSaving}>
          Save Diagnosis
        </Button>
      </div>
    </form>
  );
};
