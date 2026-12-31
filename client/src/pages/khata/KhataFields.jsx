import { SpatialSelect as Select } from '../../components/common/SpatialSelect';

// Float menus above the scrolling form without stretching the grid rows.
export const SpatialSelect = (props) => <Select {...props} portal />;
export function Field({ label, children }) {
  return (
    <div className="min-w-0 space-y-1.5">
      <div className="text-xs font-semibold text-[var(--spatial-text-body)]">{label}</div>
      {children}
    </div>
  );
}
export function Input({ label, value, onChange, numeric, ...props }) {
  return (
    <input
      className="spatial-input w-full min-w-0 px-3 py-2 text-xs"
      aria-label={label}
      placeholder={numeric ? '0.00' : label}
      inputMode={numeric ? 'decimal' : 'text'}
      value={value ?? ''}
      onChange={(e) => onChange(e.target.value)}
      {...props}
    />
  );
}
export function Check({ children, checked, onChange }) {
  return (
    <label className="flex items-center gap-2 text-sm cursor-pointer">
      <input
        type="checkbox"
        className="size-4 shrink-0 accent-[var(--spatial-primary)]"
        checked={!!checked}
        onChange={(e) => onChange(e.target.checked)}
      />
      {children}
    </label>
  );
}
