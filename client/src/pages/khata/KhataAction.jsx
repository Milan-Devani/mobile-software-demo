import { useCallback, useEffect, useRef, useState } from 'react';
import { Copy, Plus, Trash2 } from 'lucide-react';
import { Button } from '../../components/common/Button';
import { Modal } from '../../components/common/Modal';
import api from '../../services/api';
import { Field, Input, Check, SpatialSelect } from './KhataFields';
import { IntakeMobile } from './IntakeMobile';
import { SpatialDatePicker } from '../../components/common/SpatialDatePicker';
import { actions, balance, cents, eligible, kinds, mobileLabel, money, options, today } from './khata';

const blank = () => ({
  key: crypto.randomUUID(),
  brand: '',
  model: '',
  imei: '',
  intake: {},
  issue: '',
  estimate: '',
  note: '',
});
function duplicateMobile(mobile) {
  // A second handset may share specifications, but has its own identity and inspection.
  const { color, storage, os, technician } = mobile.intake;
  return { ...mobile, key: crypto.randomUUID(), imei: '', intake: { color, storage, os, technician } };
}

const methods = options({
  CASH: 'Cash',
  UPI: 'UPI',
  BANK_TRANSFER: 'Bank transfer',
  CARD: 'Card',
  OTHER: 'Other',
});
const sides = options({ receive: 'They owe us', pay: 'We owe them' });

// Sum the unpaid amounts in paise. Only a selection change should replace a manual payment.
function paymentSelection(bills) {
  const due = bills.reduce((sum, bill) => sum + bill.due, 0);
  return {
    targets: bills.map((bill) => bill.id),
    amount: due ? String(due / 100) : '',
    allowAdvance: false,
  };
}

const Row = ({ children }) => <div className="grid sm:grid-cols-2 gap-3">{children}</div>;
const section =
  'p-3 space-y-3 rounded-xl border border-[var(--spatial-border)] bg-[var(--spatial-bg-card-subtle)]';

export function KhataAction({
  type,
  initial,
  dealers,
  jobs,
  initialIds = [],
  entry,
  admin,
  financial,
  onClose,
  onSave,
  addPartner,
  defaultKind = 'dealer',
}) {
  const profile = ['add', 'edit'].includes(type);
  const movement = ['intake', 'send', 'deliver', 'back', 'confirm'].includes(type);
  const direction = ['send', 'back', 'pay'].includes(type) ? 'pay' : 'receive';
  const candidates = dealers.filter(
    (d) =>
      !d.archived &&
      (type === 'send' ? d.kind !== 'dealer' : type === 'intake' ? d.kind !== 'partner' : true),
  );
  const [data, setData] = useState(() => ({
    type,
    requestId: crypto.randomUUID(),
    vendorId: initial?.id || '',
    method: 'CASH',
    side: direction,
    date: today(),
    name: initial?.name || '',
    mobile: initial?.mobile || '',
    whatsapp: initial?.whatsapp || '',
    owner: initial?.owner || '',
    address: initial?.address || '',
    kind: initial?.kind || defaultKind,
    note: profile ? initial?.note || '' : '',
    entryId: entry?.id,
    ...paymentSelection(
      type === 'receive' && initial
        ? initial.mobiles.filter((m) => m.due > 0 && m.side === 'receive' && initialIds.includes(m.jobId))
        : [],
    ),
  }));
  const dealer = dealers.find((d) => d.id === data.vendorId);
  const [items, setItems] = useState(() => [blank()]);
  const [technicians, setTechnicians] = useState(null);
  useEffect(() => {
    if (type !== 'intake' || !admin) return;
    const controller = new AbortController();
    api.get('/khata/technicians', { signal: controller.signal })
      .then(({ data }) => setTechnicians(data.technicians))
      .catch(() => {
        if (!controller.signal.aborted) setTechnicians([]);
      });
    return () => controller.abort();
  }, [type, admin]);
  const [selected, setSelected] = useState(initialIds);
  const [changes, setChanges] = useState({});
  const [error, setError] = useState('');
  const [loading, setLoading] = useState('');
  const lock = useRef(false);
  const patch = (values) => setData((prev) => ({ ...prev, ...values }));
  const bind = (key) => ({ value: data[key] ?? '', onChange: (v) => patch({ [key]: v }) });
  const check = (key) => ({ checked: data[key], onChange: (v) => patch({ [key]: v }) });
  const field = (key, label, numeric = false) => (
    <Field label={label}>
      <Input label={label} numeric={numeric} {...bind(key)} />
    </Field>
  );
  const canCash =
    financial && ['receive', 'pay', 'intake', 'send', 'deliver', 'back', 'refund'].includes(type);
  const candidatesForJob = type === 'send' ? jobs : dealer?.mobiles.filter((m) => eligible(m, type)) || [];
  const choices = candidatesForJob.map((m) => ({
    ...m,
    key: m.id,
    cost: type === 'back' ? m.estimate || '' : m.status === 'REJECTED' ? 0 : m.total || m.estimate || '',
    result: 'REPAIRED',
    ...changes[m.id],
  }));
  const picked = choices.filter((m) => selected.includes(m.id) || selected.includes(m.jobId));
  const lines = type === 'intake' ? items : picked;
  const total = lines.reduce(
    (s, l) =>
      s + cents(['intake', 'send'].includes(type) ? l.estimate : type === 'deliver' ? l.charge : l.cost),
    0,
  );
  const amount = cents(data.amount);
  const side = ['discount', 'refund'].includes(type) ? data.side : direction;
  const previous = dealer?.[side] || 0;
  const extra = type === 'back' || type === 'confirm' || (type === 'intake' && data.confirm) ? total : 0;
  const next = previous + extra + (type === 'refund' ? amount : -amount);
  const bills = dealer?.mobiles.filter((m) => m.side === direction && m.due > 0) || [];
  const selectBills = (selection) => {
    setError('');
    patch(paymentSelection(selection));
  };
  const requiresAdvance = amount > previous && ['pay', 'receive'].includes(type);
  const updateMobile = useCallback((key, values) => {
    setError('');
    setItems((rows) => rows.map((row) => row.key === key ? { ...row, ...values } : row));
  }, []);
  const updateLine = (idx, key, value) => {
    const row = lines[idx];
    setChanges({ ...changes, [row.id]: { ...changes[row.id], [key]: value } });
  };
  const run = async (print = false) => {
    if (lock.current) return;
    setError('');
    if (!profile && !dealer) return setError('Choose a dealer or repair partner first.');
    if (movement && !lines.length) return setError('Select at least one mobile.');
    if (['confirm', 'back'].includes(type) && financial && lines.some((m) => String(m.cost).trim() === ''))
      return setError('Enter each final cost. Use 0 for a free repair.');
    if (type === 'intake') {
      const missing = items.findIndex((m) => !m.brand.trim() || !m.model.trim() || !m.issue.trim());
      if (missing !== -1) return setError(`Mobile ${missing + 1} needs a brand, model and problem.`);
    }
    if (type === 'intake' && data.confirm && lines.some((m) => !String(m.estimate).trim()))
      return setError('Enter every charge, including 0 for free repairs.');
    if (requiresAdvance && !data.allowAdvance) return setError('Confirm the extra payment as an advance.');
    lock.current = true;
    setLoading(print ? 'print' : 'save');
    try {
      await onSave(
        {
          ...data,
          revision: dealer?.revision ?? 0,
          lines: movement
            ? lines.map(({ id, brand, model, issue, imei, note, estimate, cost, result, intake }) => ({
                ...(type === 'intake' && { intake }),
                id,
                brand,
                model,
                issue,
                imei,
                note,
                estimate,
                cost,
                result,
              }))
            : undefined,
        },
        print,
      );
    } catch (e) {
      setError(e.message);
    } finally {
      lock.current = false;
      setLoading('');
    }
  };
  const close = () => {
    if (!lock.current) onClose();
  };
  return (
    <Modal
      isOpen
      onClose={close}
      maxWidth={movement ? 'max-w-5xl' : 'max-w-xl'}
      title={actions[type]}
      subtitle={initial?.name}
      footer={
        <div className="w-full space-y-3">
          {error && (
            <p role="alert" className="text-sm text-red-500">
              {error}
            </p>
          )}
          {movement && (
            <div className="flex flex-wrap justify-between text-sm font-semibold gap-2">
              <span>
                {lines.length} mobile{lines.length === 1 ? '' : 's'}
              </span>
              {financial && (
                <span>
                  {type === 'send' || (type === 'intake' && !data.confirm) ? 'Estimated' : 'Total'}{' '}
                  {money(total)}
                </span>
              )}
            </div>
          )}
          <div className="flex justify-end flex-wrap gap-2">
            <Button disabled={!!loading} variant="secondary" onClick={close}>
              Cancel
            </Button>
            {financial && (movement || ['pay', 'receive'].includes(type)) && (
              <Button
                variant="outline"
                cooldownMs={0}
                loading={loading === 'print'}
                loadingText="Saving…"
                disabled={!!loading}
                onClick={() => run(true)}
              >
                Save & print
              </Button>
            )}
            <Button
              cooldownMs={0}
              loading={loading === 'save'}
              disabled={!!loading}
              loadingText="Saving…"
              onClick={() => run()}
            >
              {profile
                ? data.kind === 'partner'
                  ? 'Save partner'
                  : 'Save dealer'
                : movement
                  ? 'Save mobiles'
                  : ['archive', 'restore', 'offset', 'reverse', 'discount', 'refund'].includes(type)
                    ? actions[type]
                    : 'Save payment'}
            </Button>
          </div>
        </div>
      }
    >
      <fieldset
        disabled={!!loading}
        className="min-w-0 space-y-4 text-[var(--spatial-text-title)]"
        inert={loading ? true : undefined}
      >
        {profile ? (
          <>
            <Row>
              {field('name', 'Shop name *')}
              {field('owner', 'Owner name')}
            </Row>
            <Row>
              {field('mobile', 'Mobile number *')}
              <Field label="WhatsApp number">
                <Input label="Same as mobile" {...bind('whatsapp')} />
              </Field>
            </Row>
            <Row>
              <Field label="Business type">
                <SpatialSelect options={options(kinds)} {...bind('kind')} />
              </Field>
              {field('address', 'Address')}
            </Row>
            {type === 'add' && admin && (
              <Row>
                {field('amount', 'Opening balance', true)}
                <Field label="Who owes the balance?">
                  <SpatialSelect options={sides} {...bind('side')} />
                </Field>
              </Row>
            )}
          </>
        ) : (
          <>
            {!initial && type === 'send' && !candidates.length && (
              <div className={section}>
                <p className="text-sm">
                  Add the shop that will repair these devices, or edit an existing dealer and choose Both.
                </p>
                {financial && (
                  <Button size="sm" icon={Plus} onClick={addPartner}>
                    Add repair partner
                  </Button>
                )}
              </div>
            )}
            {!initial && (
              <Field label="Dealer / repair partner">
                <SpatialSelect
                  searchable
                  options={candidates.map((d) => ({ label: d.name, subtitle: d.mobile, value: d.id }))}
                  placeholder="Choose a shop"
                  value={data.vendorId}
                  onChange={(vendorId) => {
                    patch({
                      vendorId,
                      targets: [],
                      amount: data.targets.length ? '' : data.amount,
                      allowAdvance: false,
                    });
                    if (type !== 'send') setSelected([]);
                  }}
                />
              </Field>
            )}
            <Row>
              <Field label="Transaction date">
                <SpatialDatePicker {...bind('date')} max={today()} />
              </Field>
              {['send', 'intake'].includes(type) && (
                <Field label="Expected return">
                  <SpatialDatePicker {...bind('expected')} />
                </Field>
              )}
              {['discount', 'refund'].includes(type) && (
                <Field label="Account">
                  <SpatialSelect options={sides} {...bind('side')} />
                </Field>
              )}
            </Row>
            {type === 'reverse' && (
              <div className={section}>
                Reverse {entry.number} · {money(Math.abs(entry.cash || entry.receive || entry.pay))}. The
                original receipt will remain in history.
              </div>
            )}
            {type === 'archive' && (
              <p className="text-sm">
                Hide this account from active dealers. All previous receipts will remain available.
              </p>
            )}
            {type === 'offset' && (
              <div className={section}>
                Up to {money(Math.min(dealer.receive, dealer.pay))} can be adjusted. Both balances will
                decrease equally. No cash changes hands.
              </div>
            )}
            {movement && type !== 'intake' && (
              <div className="space-y-2">
                <Field label={type === 'send' ? 'Select repair jobs' : 'Choose devices'}>
                  <SpatialSelect
                    searchable
                    value=""
                    placeholder="Search job, model or IMEI"
                    options={choices
                      .filter((m) => !picked.includes(m))
                      .map((m) => ({
                        value: m.id,
                        label: m.job + ' · ' + mobileLabel(m),
                        subtitle: [m.imei, m.issue].filter(Boolean).join(' · '),
                      }))}
                    onChange={(key) => setSelected([...selected, key])}
                  />
                </Field>
                {choices.length > 0 && (
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => setSelected(choices.slice(0, 50).map((m) => m.id))}
                  >
                    Select all ({Math.min(50, choices.length)})
                  </Button>
                )}
                {!choices.length && (
                  <p className="text-sm text-[var(--spatial-text-muted)]">
                    {type === 'deliver'
                      ? 'Confirm charges first. Only ready or rejected devices can be handed over.'
                      : 'No eligible devices here.'}
                  </p>
                )}
              </div>
            )}
            {movement &&
              lines.map((m, i) => {
                const input = (key, title, numeric = false) => (
                  <Input
                    label={title + ' ' + (i + 1)}
                    placeholder={title}
                    numeric={numeric}
                    value={m[key]}
                    onChange={(v) => updateLine(i, key, v)}
                  />
                );
                return (
                  <div key={m.key} className={section}>
                    <div className="flex items-center justify-between gap-2">
                      <strong className="min-w-0 text-sm [overflow-wrap:anywhere]">
                        {i + 1}. {type === 'intake' ? 'Mobile' : m.job + ' · ' + mobileLabel(m)}
                      </strong>
                      <div className="flex gap-1">
                        {type === 'intake' && (
                          <Button
                            size="sm"
                            variant="ghost"
                            icon={Copy}
                            disabled={items.length >= 50}
                            onClick={() => setItems([...items, duplicateMobile(m)])}
                          >
                            Duplicate
                          </Button>
                        )}
                        <Button
                          size="sm"
                          variant="ghost"
                          icon={Trash2}
                          aria-label={'Remove mobile ' + (i + 1)}
                          disabled={type === 'intake' && items.length === 1}
                          onClick={() =>
                            type === 'intake'
                              ? setItems(items.filter((r) => r.key !== m.key))
                              : setSelected(selected.filter((k) => k !== m.jobId && k !== m.id))
                          }
                        />
                      </div>
                    </div>
                    {type === 'intake' ? (
                      <IntakeMobile
                        mobile={m}
                        number={i + 1}
                        financial={financial}
                        technicians={admin ? technicians : undefined}
                        updateMobile={updateMobile}
                      />
                    ) : (
                      <div className="grid gap-3 sm:grid-cols-3 items-center">
                        <p
                          className={`text-sm [overflow-wrap:anywhere] ${type === 'back' ? '' : 'sm:col-span-2'}`}
                        >
                          {m.issue} {m.imei && ' · ' + m.imei}
                        </p>
                        {type === 'back' && (
                          <Field label="Repair result">
                            <SpatialSelect
                              value={m.result}
                              onChange={(v) => updateLine(i, 'result', v)}
                              options={options({
                                REPAIRED: 'Repaired',
                                PARTIAL: 'Partially repaired',
                                NOT_REPAIRED: 'Not repaired',
                              })}
                            />
                          </Field>
                        )}
                        {financial &&
                          (type === 'deliver' ? (
                            <strong>{money(m.due)} due</strong>
                          ) : type === 'send' ? (
                            <Field label="Estimate">{input('estimate', 'Estimate', true)}</Field>
                          ) : (
                            <Field label={type === 'back' ? 'Final cost' : 'Repair charge'}>
                              {input('cost', 'Final cost', true)}
                            </Field>
                          ))}
                      </div>
                    )}
                  </div>
                );
              })}
            {type === 'intake' && (
              <>
                <Button
                  icon={Plus}
                  variant="secondary"
                  disabled={items.length >= 50}
                  onClick={() => setItems([...items, blank()])}
                >
                  Add mobile
                </Button>
                {financial && (
                  <Check {...check('confirm')}>Charges agreed. Add these amounts to Khata now.</Check>
                )}
                {!data.confirm && (
                  <p className="text-xs text-[var(--spatial-text-muted)]">
                    Estimates stay separate until you confirm the repair charges.
                  </p>
                )}
              </>
            )}
            {type === 'deliver' && (
              <>
                <Check {...check('handover')}>The dealer checked and accepted these devices.</Check>
                {financial && <Check {...check('credit')}>Allow delivery with payment still due</Check>}
              </>
            )}
            {financial && (['confirm', 'back'].includes(type) || data.confirm) && (
              <Field label="Payment due date (optional)">
                <SpatialDatePicker {...bind('dueDate')} />
              </Field>
            )}
            {financial && (canCash || ['discount', 'offset'].includes(type)) && (
              <div className={section}>
                {type !== 'offset' && <p className="text-sm font-medium">{balance(side, previous)}</p>}
                <Row>
                  {field(
                    'amount',
                    movement ? (direction === 'receive' ? 'Received now' : 'Paid now') : 'Amount *',
                    true,
                  )}
                  {canCash && (
                    <Field label="Payment method">
                      <SpatialSelect options={methods} {...bind('method')} />
                    </Field>
                  )}
                </Row>
                {canCash && amount > 0 && field('reference', 'Reference number (optional)')}
                {requiresAdvance && (
                  <Check {...check('allowAdvance')}>Keep the extra {money(Math.abs(next))} as advance</Check>
                )}
                {type !== 'offset' && (
                  <p className="text-sm font-bold">After saving · {balance(side, next)}</p>
                )}
              </div>
            )}
            {['pay', 'receive'].includes(type) && bills.length > 0 && (
              <details open={data.targets.length > 0}>
                <summary className="cursor-pointer text-sm text-[var(--spatial-primary)]">
                  {data.targets.length
                    ? data.targets.length + ' selected first'
                    : 'Oldest unpaid first · Choose specific bills'}
                </summary>
                <div className="space-y-2 mt-2">
                  {[...new Set(bills.map((b) => b.batch))].map((batch) => (
                    <Button
                      key={batch}
                      size="sm"
                      variant="secondary"
                      onClick={() => selectBills(bills.filter((b) => b.batch === batch))}
                    >
                      {batch}
                    </Button>
                  ))}
                  {bills.map((b) => (
                    <Check
                      key={b.id}
                      checked={data.targets.includes(b.id)}
                      onChange={(checked) =>
                        selectBills(
                          bills.filter((bill) =>
                            bill.id === b.id ? checked : data.targets.includes(bill.id),
                          ),
                        )
                      }
                    >
                      {b.job} · {mobileLabel(b)} · {money(b.due)}
                    </Check>
                  ))}
                  <p className="text-xs text-[var(--spatial-text-muted)]">
                    Any extra goes to the oldest unpaid bills, then to advance.
                  </p>
                </div>
              </details>
            )}
          </>
        )}
        {field('note', ['reverse', 'offset', 'discount', 'refund'].includes(type) ? 'Reason *' : 'Notes')}
      </fieldset>
    </Modal>
  );
}
