import { memo, useState } from 'react';
import { ChevronDown, ListChecks } from 'lucide-react';
import { INWARD_CHECKLIST_CONFIG, getDefaultChecklist } from '../../utils/checklistConstants';
import { Check, Field, Input, SpatialSelect } from './KhataFields';

const brands = ['Apple', 'Samsung', 'Google Pixel', 'Xiaomi / Redmi', 'OnePlus', 'Motorola', 'Oppo / Vivo', 'Realme'];
const capacities = ['16GB', '32GB', '64GB', '128GB', '256GB', '512GB', '1TB', '2TB'];
const conditions = [
  { value: 'Wear And Tear', label: 'Wear And Tear (Normal use)' },
  'Mint / Flawless',
  'Minor Scratches on Glass/Frame',
  'Deep Scratches / Dents',
  'Cracked Screen / Broken Glass',
  'Swollen Battery / Back Lifted',
  'Bent Chassis / Water Contact',
];
const accessories = ['SIM Card', 'Original Charger', 'Cable', 'Protective Case'];
const grid = 'grid gap-3 sm:grid-cols-2 lg:grid-cols-3';

function ChoiceOrText({ label, value, choices, placeholder, onChange, maxLength }) {
  const [custom, setCustom] = useState(() => !!value && !choices.includes(value));
  if (custom) {
    return (
      <div className="flex items-center gap-2">
        <Input autoFocus label={label} value={value} onChange={onChange} maxLength={maxLength} />
        <button
          type="button"
          className="text-xs text-[var(--spatial-primary)] shrink-0"
          onClick={() => { setCustom(false); onChange(''); }}
        >
          Use list
        </button>
      </div>
    );
  }
  return (
    <SpatialSelect
      placeholder={placeholder}
      value={value || ''}
      options={[...choices, { value: 'custom', label: 'Other — type it in' }]}
      onChange={(v) => {
        setCustom(v === 'custom');
        onChange(v === 'custom' ? '' : v);
      }}
    />
  );
}

function More({ title, icon: Icon, summary, children }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="border-t border-[var(--spatial-border)]">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        className="flex items-center gap-2 w-full py-2.5 text-xs text-left cursor-pointer"
      >
        <Icon className="size-4 shrink-0 text-[var(--spatial-primary)]" />
        <span className="font-semibold">{title}</span>
        <span className="ml-auto truncate text-[var(--spatial-text-muted)]">{summary || 'Optional'}</span>
        <ChevronDown className={`size-4 shrink-0 transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>
      {open && <div className="space-y-3 pb-3">{children}</div>}
    </div>
  );
}

function Inspection({ info, patch }) {
  const selected = info.accessories || [];
  const checklist = info.checklist || {};
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <span>Check what you tested. Leave the rest blank.</span>
        <button
          type="button"
          className="rounded-full border border-[var(--spatial-border)] px-3 py-1.5 text-[var(--spatial-primary)]"
          onClick={() => patch({ checklist: getDefaultChecklist() })}
        >
          ✓ All functional / good
        </button>
      </div>
      <div className="grid gap-2 md:grid-cols-2">
        {INWARD_CHECKLIST_CONFIG.map(({ key, label, defaultVal }) => (
          <div key={key} role="group" aria-label={label}
            className="flex items-center justify-between gap-2 rounded-xl border border-[var(--spatial-border)] p-2 text-xs">
            <span>{label}</span>
            <div className="flex rounded-lg bg-[var(--spatial-bg-card)] p-0.5">
              {['Yes', 'No'].map((answer) => {
                const active = checklist[key] === answer;
                const color = answer === defaultVal ? 'bg-emerald-600 text-white' : 'bg-rose-600 text-white';
                return (
                  <button
                    key={answer}
                    type="button"
                    aria-pressed={active}
                    className={`rounded-md px-2.5 py-1.5 font-semibold ${active ? color : 'text-[var(--spatial-text-muted)]'}`}
                    onClick={() => {
                      const next = { ...checklist };
                      if (active) delete next[key];
                      else next[key] = answer;
                      patch({ checklist: next });
                    }}
                  >
                    {answer}
                  </button>
                );
              })}
            </div>
          </div>
        ))}
      </div>
      <div className="grid sm:grid-cols-2 gap-3 items-end">
        <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-2.5 text-rose-500">
          <Check checked={info.waterDamage} onChange={(waterDamage) => patch({ waterDamage })}>
            Liquid / water damage suspected
          </Check>
        </div>
        <Field label="Condition notes">
          <Input label="Condition notes" placeholder="e.g. Scratch near the camera" maxLength={1000}
            value={info.conditionNotes} onChange={(conditionNotes) => patch({ conditionNotes })} />
        </Field>
      </div>
      <Field label="Accessories received">
        <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
          {accessories.map((item) => (
            <div key={item} className="rounded-xl p-2 border border-[var(--spatial-border)]">
              <Check checked={selected.includes(item)} onChange={(checked) => patch({
                accessories: checked ? [...selected, item] : selected.filter((a) => a !== item),
              })}>
                {item}
              </Check>
            </div>
          ))}
        </div>
      </Field>
    </>
  );
}

// When entering a batch, typing in one mobile should not redraw every other inspection.
export const IntakeMobile = memo(function IntakeMobile({ mobile, number, financial, technicians, updateMobile }) {
  const info = mobile.intake;
  const onChange = (values) => updateMobile(mobile.key, values);
  const patch = (values) => onChange({ intake: { ...info, ...values } });
  const bind = (key) => ({ value: info[key] || '', onChange: (v) => patch({ [key]: v }) });
  const inspected = Object.keys(info.checklist || {}).length;
  const received = info.accessories?.length || 0;
  const os = mobile.brand.trim().toLowerCase() === 'apple' ? 'iOS' : 'Android';
  const input = (key, label, placeholder, props) => (
    <Field label={label}>
      <Input label={label + ' ' + number} placeholder={placeholder} value={mobile[key]}
        onChange={(value) => onChange({ [key]: value })} {...props} />
    </Field>
  );
  return (
    <>
      <div className={grid} onKeyDown={(event) => {
        if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return;
        if (!event.currentTarget.contains(event.target) || !event.target.matches('input.spatial-input, textarea')) return;
        event.preventDefault();
        const fields = Array.from(event.currentTarget.querySelectorAll('input.spatial-input, textarea'));
        fields[fields.indexOf(event.target) + 1]?.focus();
      }}>
        <div className="col-span-full grid gap-3 sm:grid-cols-2">
          <Field label="Brand *">
            <ChoiceOrText label="Brand" choices={brands} value={mobile.brand} maxLength={100}
              placeholder="Choose brand" onChange={(brand) => onChange({ brand, intake: { ...info, os: '' } })} />
          </Field>
          {input('model', 'Model name / number *', 'e.g. iPhone 14 Pro / Galaxy S23 Ultra', { maxLength: 150 })}
        </div>
        <Field label="Color">
          <Input label="Color" placeholder="e.g. Midnight" maxLength={50} {...bind('color')} />
        </Field>
        <Field label="Storage">
          <ChoiceOrText label="Storage" placeholder="Choose storage" maxLength={50} choices={capacities} {...bind('storage')} />
        </Field>
        <Field label="Operating system">
          <SpatialSelect options={['iOS', 'Android', 'Other']} {...bind('os')} value={info.os || os} />
        </Field>
        {input('imei', 'IMEI (optional)', '15-digit IMEI', { inputMode: 'numeric', maxLength: 50 })}
        <Field label="Serial number">
          <Input label="Serial number" maxLength={100} {...bind('serial')} />
        </Field>
        <Field label="Passcode / PIN">
          <Input label="Passcode / PIN" placeholder="For technician testing" type="password"
            autoComplete="new-password" maxLength={50} {...bind('passcode')} />
          <p className="text-xs text-[var(--spatial-text-muted)]">Hidden on receipts and printouts.</p>
        </Field>
        <Field label="Cosmetic condition">
          <SpatialSelect options={conditions} {...bind('cosmetic')} value={info.cosmetic || 'Wear And Tear'} />
        </Field>
        {technicians !== undefined && (
          <Field label="Assign technician">
            <SpatialSelect
              options={[{ value: '', label: 'Unassigned' }, ...(technicians || [])]}
              disabled={!technicians?.length}
              {...bind('technician')}
            />
            {!technicians?.length && (
              <p className="text-xs text-[var(--spatial-text-muted)]">
                {technicians === null ? 'Loading technicians…' : 'No technician available. You can assign one later.'}
              </p>
            )}
          </Field>
        )}
        {financial && input('estimate', 'Amount', '0.00', { numeric: true })}
        <div className="col-span-full">
          <Field label="Reported problem *">
            <textarea
              className="spatial-input block w-full min-w-0 px-3 py-2 text-xs resize-y [field-sizing:content]"
              rows={1}
              maxLength={1000}
              aria-label={'Reported problem ' + number}
              placeholder="e.g. Phone is not charging"
              value={mobile.issue}
              onChange={(event) => onChange({ issue: event.target.value })}
            />
          </Field>
        </div>
      </div>
      <More icon={ListChecks} title="Inspection & accessories" summary={[
        inspected > 0 && inspected + '/' + INWARD_CHECKLIST_CONFIG.length + ' checked',
        info.waterDamage && 'Water damage suspected',
        info.conditionNotes && 'Notes',
        received > 0 && received + (received === 1 ? ' item' : ' items'),
      ].filter(Boolean).join(' · ')}>
        <Inspection info={info} patch={patch} />
      </More>
    </>
  );
});
