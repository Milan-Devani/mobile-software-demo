import { useState, useEffect, useRef } from 'react';
import { useSearchParams, useNavigate } from 'react-router-dom';
import { useSelector } from 'react-redux';
import {
  ArrowDownLeft,
  ArrowUpRight,
  Smartphone,
  Send,
  Plus,
  ArrowLeft,
  ChevronRight,
  Pencil,
  Search,
  RefreshCw,
  BookOpen,
  FileText,
  MessageCircle,
  RotateCcw,
  Inbox,
  HandCoins,
  ArrowLeftRight,
} from 'lucide-react';
import toast from 'react-hot-toast';
import { getShopDetails } from '../../utils/shopProfile';
import api from '../../services/api';
import { Button } from '../../components/common/Button';
import { LoadingSpinner } from '../../components/common/Card';
import { SpatialSelect } from '../../components/common/SpatialSelect';
import { SpatialDateFilter } from '../../components/common/SpatialDateFilter';
import { KhataAction } from './KhataAction';
import { KhataStatement, shareText, entryDescription } from './KhataStatement';
import {
  actions,
  kinds,
  dateLabel,
  money,
  balance,
  mobileLabel,
  cents,
  status,
  eligible,
  options,
  inRange,
  today,
} from './khata';

const muted = 'text-xs text-[var(--spatial-text-muted)]';
const green = 'text-emerald-700 dark:text-emerald-400';
const red = 'text-rose-600 dark:text-rose-400';
const wrap = 'flex items-center flex-wrap gap-2';
const row = 'flex flex-wrap items-center gap-3 px-4 sm:px-5 py-4 border-t border-[var(--spatial-border)]';
const allDates = { preset: 'ALL', startDate: '', endDate: '' };
const sum = (items, fn) => items.reduce((n, item) => n + fn(item), 0);
const overdue = (m) => !!m.due && m.dueDate && m.dueDate < today();
const badge = 'rounded-full px-2.5 py-1 text-[11px] font-semibold';
const activePill =
  badge +
  ' bg-[var(--spatial-bg-card-subtle)] text-[var(--spatial-text-body)] border border-[var(--spatial-border)]';
const isReceipt = (e) =>
  e.cash || e.lines.length || ['discount', 'offset', 'reverse', 'refund'].includes(e.type);

function Totals({ dealers, financial, single, onTab }) {
  const mobiles = dealers.flatMap((d) => d.mobiles).filter((m) => !m.returned);
  const stats = [
    ...(financial
      ? [
          [
            single ? balance('receive', single.receive).split(' ₹')[0] : 'Money to receive',
            money(single ? Math.abs(single.receive) : sum(dealers, (d) => Math.max(0, d.receive))),
            ArrowDownLeft,
            green,
            'bg-emerald-500/10',
            'receive',
          ],
          [
            single ? balance('pay', single.pay).split(' ₹')[0] : 'Money to pay',
            money(single ? Math.abs(single.pay) : sum(dealers, (d) => Math.max(0, d.pay))),
            ArrowUpRight,
            red,
            'bg-rose-500/10',
            'pay',
          ],
        ]
      : []),
    [
      'With us',
      mobiles.filter((m) => m.side === 'receive' && !m.outside).length,
      Smartphone,
      'text-[var(--spatial-primary)]',
      'bg-blue-500/10',
      'here',
    ],
    [
      'Outside repairs',
      mobiles.filter((m) => m.side === 'pay').length,
      Send,
      'text-amber-600 dark:text-amber-400',
      'bg-amber-500/10',
      'outside',
    ],
  ];
  return (
    <div className={'grid grid-cols-2 gap-3 ' + (financial ? 'lg:grid-cols-4' : '')}>
      {stats.map(([title, value, Icon, color, bg, key]) => (
        <button
          type="button"
          key={key}
          onClick={() => onTab(key)}
          className="spatial-card spatial-card-hover p-4 text-left cursor-pointer"
        >
          <div className="flex gap-2 items-center justify-between">
            <span className="text-[13px] text-[var(--spatial-text-body)] font-medium">{title}</span>
            <span className={'shrink-0 p-2 rounded-xl ' + color + ' ' + bg}>
              <Icon size={17} />
            </span>
          </div>
          <p className={'mt-2 font-bold text-xl sm:text-2xl tabular-nums tracking-tight break-all ' + color}>
            {value}
          </p>
        </button>
      ))}
    </div>
  );
}

function Report({ entries, dealers }) {
  const costs = new Map(dealers.flatMap((d) => d.mobiles.map((m) => [m.id, m.internalCost])));
  const bills = entries.filter((e) => e.type !== 'add').flatMap((e) => e.bills);
  const repairs = bills.filter((b) => b.side === 'receive');
  const charges = sum(repairs, (b) => b.value);
  const cost = sum(repairs, (b) => costs.get(b.id) || 0);
  const items = [
    ['Dealer charges', charges],
    ['Recorded costs for these jobs', cost],
    ['Estimated margin', charges - cost],
    ['Outside charges incurred', sum(bills, (b) => (b.side === 'pay' ? b.value : 0))],
    ['Money in', sum(entries, (e) => Math.max(0, e.cash))],
    ['Money out', sum(entries, (e) => Math.max(0, -e.cash))],
  ];
  return (
    <section className="space-y-3 px-4 pb-5">
      <div className="grid sm:grid-cols-3 grid-cols-2 gap-3">
        {items.map(([label, value]) => (
          <div className="rounded-xl p-3 border border-[var(--spatial-border)]" key={label}>
            <p className={muted}>{label}</p>
            <p className="font-semibold text-lg tabular-nums">{money(value)}</p>
          </div>
        ))}
      </div>
      <p className={muted}>
        Margin uses dealer charges confirmed in the selected period, less recorded partner costs and parts at
        current purchase prices (estimated parts when none are installed) for those phones. It excludes
        discounts, labour and overhead. Cash includes advances and reversals. Balances above are current.
      </p>
    </section>
  );
}

function ShopRow({ dealer: d, open, financial }) {
  const pending = d.mobiles.filter((m) => !m.returned);
  return (
    <button
      className={row + ' w-full text-left hover:bg-[var(--spatial-bg-card-hover)] cursor-pointer'}
      onClick={() => open(d)}
    >
      <span className="w-10 h-10 hidden sm:grid place-items-center font-bold rounded-xl bg-blue-500/10 text-[var(--spatial-primary)]">
        {d.name.slice(0, 2).toUpperCase()}
      </span>
      <div className="min-w-32 flex-1">
        <p className="font-semibold break-words">{d.name}</p>
        <p className={muted}>
          {d.mobile} · {kinds[d.kind]}
          {d.archived ? ' · Archived' : ''}
        </p>
      </div>
      <div className="hidden md:flex gap-2 text-xs items-center">
        {pending.length > 0 && <span className={activePill}>{pending.length} open</span>}
        {d.mobiles.some(overdue) && (
          <span className={badge + ' text-amber-600 dark:text-amber-400 bg-amber-500/10'}>Overdue</span>
        )}
      </div>
      {financial && (
        <div className="flex flex-col sm:min-w-44 text-right font-semibold text-xs sm:text-sm tabular-nums">
          {!!d.receive && <span className={green}>{balance('receive', d.receive)}</span>}
          {!!d.pay && <span className={red}>{balance('pay', d.pay)}</span>}
          {!d.receive && !d.pay && <span className={muted}>Settled</span>}
        </div>
      )}
      <ChevronRight size={16} className="opacity-50" />
    </button>
  );
}

function DeviceRow({ m, financial, open, choose, selected }) {
  const navigate = useNavigate();
  const type = m.side === 'pay' ? 'back' : m.confirmed ? 'deliver' : 'confirm';
  const can = eligible(m, type) && financial;
  return (
    <div className={row}>
      {choose && (
        <input
          type="checkbox"
          aria-label={'Select ' + m.job}
          checked={selected}
          disabled={!can}
          onChange={() => choose(m)}
          className="size-4 accent-[var(--spatial-primary)]"
        />
      )}
      <div className="min-w-40 flex-1">
        <button
          className="font-semibold text-[var(--spatial-primary)] cursor-pointer hover:underline text-left"
          onClick={() => navigate('/jobs/' + m.jobId)}
        >
          {mobileLabel(m)}
        </button>
        <p className={muted}>
          {m.job} · {m.dealer.name} · {dateLabel(m.date)}
        </p>
        <p className="text-xs mt-1 break-words">{[m.imei, m.issue, m.note].filter(Boolean).join(' · ')}</p>
        <p className={muted}>{m.batch}</p>
      </div>
      <div className="space-y-1">
        <span className={activePill + ' capitalize'}>{status(m)}</span>
        {m.expected && !m.returned && <p className={muted}>Expected {dateLabel(m.expected)}</p>}
      </div>
      {financial && (
        <div className="min-w-28 sm:text-right text-xs">
          <strong>{m.confirmed ? money(cents(m.charge)) : 'Est. ' + money(cents(m.estimate))}</strong>
          {m.side === 'receive' && m.confirmed && (
            <p className={muted}>
              Cost {money(m.internalCost)} · Est. margin {money(cents(m.charge) - m.internalCost)}
            </p>
          )}
          {m.confirmed && <p className={m.due ? red : green}>{m.due ? money(m.due) + ' due' : 'Settled'}</p>}
          {!!m.due && m.dueDate && (
            <p className={overdue(m) ? red : muted}>
              {overdue(m) ? 'Overdue ' : 'Due '}
              {dateLabel(m.dueDate)}
            </p>
          )}
        </div>
      )}
      {can && (
        <Button size="sm" variant="outline" onClick={() => open(type, m.dealer, [m.id])}>
          {type === 'deliver' ? 'Deliver' : actions[type]}
        </Button>
      )}
    </div>
  );
}

export function DealerKhata() {
  const [params, setParams] = useSearchParams();
  const user = useSelector((s) => s.auth.user);
  const shop = getShopDetails(useSelector((s) => s.settings.shop));
  const admin = ['admin', 'developer'].includes(user?.role_id);
  const financial = admin || user?.role_id === 'staff';
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [dialog, setDialog] = useState(null);
  const [sheet, setSheet] = useState(null);
  const [search, setSearch] = useState('');
  const [dates, setDates] = useState(allDates);
  const [selected, setSelected] = useState([]);
  const [limit, setLimit] = useState(30);
  const version = useRef(0);
  const detailId = params.get('dealer');
  const dealers = data?.dealers || [];
  const dealer = dealers.find((d) => d.id === detailId);
  const tab = params.get('tab') || (detailId ? (financial ? 'Khata' : 'Mobiles') : 'Overview');
  const filter = params.get('filter') || 'all';
  const open = (type, initial = dealer, initialIds = [], entry = null) =>
    setDialog({ type, initial, initialIds, entry });
  const go = (id, section, by) => {
    setSearch('');
    setSelected([]);
    setLimit(30);
    setDates(allDates);
    setParams({ ...(id && { dealer: id }), ...(section && { tab: section }), ...(by && { filter: by }) });
  };
  async function refresh() {
    const v = ++version.current;
    try {
      const { data: response } = await api.get('/khata');
      if (v === version.current) {
        setData(response);
        setError('');
      }
      return response;
    } catch (e) {
      if (v === version.current) setError(e.message);
      return null;
    }
  }
  useEffect(() => {
    refresh();
    return () => {
      version.current++;
    };
  }, []);
  useEffect(() => {
    if (!data || !params.get('action')) return;
    const action = params.get('action');
    const ids = (params.get('jobs') || '').split(',').filter(Boolean);
    const match =
      action === 'back'
        ? dealers.find((d) => d.mobiles.some((m) => m.side === 'pay' && !m.returned && ids.includes(m.jobId)))
        : dealer;
    if (
      action === 'back' &&
      (!match ||
        !ids.every((id) => match.mobiles.some((m) => m.side === 'pay' && !m.returned && id === m.jobId)))
    ) {
      toast.error('Select devices currently with the same repair partner.');
    } else if (action === 'send' && ids.some((id) => !data.available.some((j) => j.id === id))) {
      toast.error('Choose open jobs that are still in your workshop.');
    } else if (
      ['send', 'back', 'receive', 'confirm', 'deliver'].includes(action) &&
      (financial || action === 'send')
    ) {
      setDialog({ type: action, initial: match, initialIds: ids });
    }
    setParams(match ? { dealer: match.id, tab: 'Mobiles' } : {}, { replace: true });
  }, [data, params, dealer, dealers, financial, setParams]);
  async function save(body, print) {
    const { data: result } = await api.post('/khata', body);
    const latest = await refresh();
    const updated = latest?.dealers.find((d) => d.id === result.vendorId);
    if (updated && dialog?.resume && updated.kind !== 'dealer') {
      setDialog({ ...dialog.resume, initial: updated });
      go(result.vendorId, 'Mobiles');
    } else {
      setDialog(null);
      go(result.vendorId, body.lines ? 'Mobiles' : undefined);
    }
    if (!updated) {
      toast.error('Saved. Refresh to see the new balance.');
      return;
    }
    toast.success('Saved in ' + updated.name);
    const entry = updated.history?.find((e) => e.id === result.entryId);
    if (print && entry) setSheet({ dealer: updated, entries: [entry], receipt: true });
  }
  if (error)
    return (
      <div className="spatial-card p-6 space-y-4">
        <h1 className="text-xl font-bold">Dealer Khata</h1>
        <p>{error}</p>
        <Button loadingText="Retrying…" onClick={refresh} icon={RefreshCw}>
          Retry
        </Button>
      </div>
    );
  if (!data) return <LoadingSpinner label="Opening Dealer Khata…" />;
  if (detailId && !dealer)
    return (
      <Button icon={ArrowLeft} onClick={() => go()}>
        Back to dealers
      </Button>
    );
  const active = dealers.filter((d) => !d.archived);
  const scope = dealer ? [dealer] : active;
  const tabs = dealer
    ? financial
      ? ['Khata', 'Mobiles', 'Payments', 'Receipts', 'History', 'Reports']
      : ['Mobiles']
    : ['Overview', 'Dealers', 'Mobile register', ...(financial ? ['Payment history', 'Reports'] : [])];
  const mobileTab = ['Mobiles', 'Mobile register'].includes(tab);
  const listTab = ['Overview', 'Dealers'].includes(tab);
  const searchMatch = (...fields) =>
    fields.filter(Boolean).join(' ').toLowerCase().includes(search.toLowerCase().trim());
  const matchShop = (d) =>
    searchMatch(
      d.name,
      d.mobile,
      d.owner,
      ...d.mobiles.map((m) => [m.imei, m.job, m.batch, m.model].join(' ')),
    );
  const matching = dealers.filter(
    (d) =>
      (filter === 'archived' ? d.archived : !d.archived) &&
      matchShop(d) &&
      (['receive', 'pay'].includes(filter)
        ? d[filter] > 0
        : filter === 'overdue'
          ? d.mobiles.some(overdue)
          : filter === 'settled'
            ? !d.receive && !d.pay
            : true),
  );
  const mobiles = scope
    .flatMap((d) => d.mobiles.map((m) => ({ ...m, dealer: d })))
    .filter(
      (m) =>
        inRange(m.date, dates) &&
        searchMatch(m.job, m.imei, m.model, m.brand, m.dealer.name, m.batch) &&
        (filter === 'here'
          ? !m.returned && m.side === 'receive' && !m.outside
          : filter === 'outside'
            ? !m.returned && m.side === 'pay'
            : filter === 'overdue'
              ? overdue(m)
              : filter === 'returned'
                ? !!m.returned
                : filter === 'open'
                  ? !m.returned
                  : true),
    )
    .sort((a, b) => b.date.localeCompare(a.date));
  const entries = (dealer ? [dealer] : dealers)
    .flatMap((d) => (d.history || []).map((e) => ({ ...e, dealer: d })))
    .filter(
      (e) =>
        inRange(e.date, dates) &&
        searchMatch(e.label, e.number, e.dealer.name, e.note, e.reference, e.staff) &&
        (tab === 'Payments' || tab === 'Payment history'
          ? !!e.cash
          : tab === 'Receipts'
            ? isReceipt(e)
            : true),
    )
    .sort((a, b) => b.at.localeCompare(a.at) || b.seq - a.seq);
  if (tab === 'Overview')
    matching.sort(
      (a, b) =>
        Number(b.mobiles.some(overdue)) - Number(a.mobiles.some(overdue)) ||
        b.mobiles.filter((m) => !m.returned).length - a.mobiles.filter((m) => !m.returned).length ||
        (b.receive || 0) - (a.receive || 0),
    );
  const count = listTab ? matching.length : mobileTab ? mobiles.length : entries.length;
  const pick = (m) =>
    setSelected(selected.includes(m.id) ? selected.filter((id) => id !== m.id) : [...selected, m.id]);
  const selectedItems = mobiles.filter((m) => selected.includes(m.id));
  const quick = (type, Icon, primary = false) => (
    <Button icon={Icon} variant={primary ? 'primary' : 'outline'} onClick={() => open(type)}>
      {actions[type]}
    </Button>
  );
  const filters = listTab
    ? {
        all: 'Active shops',
        ...(financial
          ? { receive: 'Money to receive', pay: 'Money to pay', overdue: 'Overdue', settled: 'Settled' }
          : {}),
        archived: 'Archived',
      }
    : {
        all: 'All mobiles',
        here: 'With us',
        outside: 'Outside',
        open: 'Open',
        returned: 'Returned',
        ...(financial ? { overdue: 'Overdue' } : {}),
      };
  return (
    <div className="space-y-5 text-[var(--spatial-text-title)] text-sm pb-8">
      {dealer && (
        <Button size="sm" variant="ghost" icon={ArrowLeft} onClick={() => go()}>
          Dealer Khata
        </Button>
      )}
      <div className="flex items-center flex-wrap gap-3 justify-between">
        <div>
          <h1 className="text-2xl sm:text-3xl font-bold tracking-tight">{dealer?.name || 'Dealer Khata'}</h1>
          <p className="mt-1 text-[var(--spatial-text-muted)]">
            {dealer
              ? [
                  dealer.owner !== dealer.name && dealer.owner,
                  dealer.mobile,
                  kinds[dealer.kind],
                  dealer.address,
                ]
                  .filter(Boolean)
                  .join(' · ')
              : 'Track dealer repairs, outside work and payments.'}
          </p>
        </div>
        <div className={wrap}>
          <Button variant="ghost" icon={RefreshCw} aria-label="Refresh Khata" onClick={refresh} />
          {financial && (!dealer ? quick('add', Plus, true) : !dealer.archived && quick('edit', Pencil))}
          {dealer && admin && (
            <Button variant="secondary" onClick={() => open(dealer.archived ? 'restore' : 'archive')}>
              {dealer.archived ? 'Restore' : 'Archive'}
            </Button>
          )}
        </div>
      </div>
      <Totals
        dealers={scope}
        financial={financial}
        single={dealer}
        onTab={(by) => {
          if (['receive', 'pay'].includes(by)) go(detailId, dealer ? 'Khata' : 'Dealers', dealer ? null : by);
          else go(detailId, dealer ? 'Mobiles' : 'Mobile register', by);
        }}
      />
      {dealer && financial && (
        <div className={wrap + ' justify-between'}>
          <div className="font-semibold">
            {dealer.receive === dealer.pay
              ? 'Net balance · ₹0'
              : (dealer.receive > dealer.pay ? 'Net to receive ' : 'Net to pay ') +
                money(Math.abs(dealer.receive - dealer.pay))}
          </div>
          <div className={wrap}>
            <Button
              size="sm"
              variant="secondary"
              icon={FileText}
              onClick={() =>
                setSheet({ dealer, entries: dealer.history.filter((e) => inRange(e.date, dates)) })
              }
            >
              Statement
            </Button>
            {dealer.receive > 0 && (
              <Button
                size="sm"
                variant="outline"
                icon={MessageCircle}
                onClick={() =>
                  shareText(
                    dealer,
                    [
                      shop.name,
                      'Hello ' +
                        dealer.name +
                        ', your pending repair balance is ' +
                        money(dealer.receive) +
                        '. Please arrange payment when convenient.',
                      shop.phone,
                    ]
                      .filter(Boolean)
                      .join('\n'),
                  )
                }
              >
                Remind
              </Button>
            )}
            {admin && !dealer.archived && (
              <>
                {dealer.receive > 0 && dealer.pay > 0 && quick('offset', ArrowLeftRight)}
                {(dealer.receive > 0 || dealer.pay > 0) && (
                  <Button size="sm" variant="ghost" onClick={() => open('discount')}>
                    Discount
                  </Button>
                )}
                {(dealer.receive < 0 || dealer.pay < 0) && (
                  <Button size="sm" variant="ghost" onClick={() => open('refund')}>
                    Refund advance
                  </Button>
                )}
              </>
            )}
          </div>
        </div>
      )}
      {!dealer?.archived && active.length > 0 && (
        <div className={wrap}>
          {dealer?.kind !== 'partner' && quick('intake', Inbox, true)}
          {dealer?.kind !== 'dealer' && quick('send', Send, dealer?.kind === 'partner')}
          {financial && quick('receive', HandCoins)}
          {financial && quick('pay', ArrowUpRight)}
        </div>
      )}
      <div className="spatial-card !overflow-visible">
        <div className="p-3 sm:p-4 flex flex-wrap gap-2 items-center">
          {tabs.map((t) => (
            <Button
              key={t}
              variant={tab === t ? 'primary' : 'ghost'}
              aria-pressed={tab === t}
              onClick={() => go(detailId, t)}
            >
              {t}
            </Button>
          ))}
        </div>
        <div className={wrap + ' px-4 pb-4'}>
          <div className="relative min-w-44 flex-1">
            <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 opacity-60" />
            <input
              className="spatial-input w-full pl-9 pr-3 py-2 text-xs"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setLimit(30);
                setSelected([]);
              }}
              placeholder={
                listTab
                  ? 'Search shop, mobile, IMEI or job…'
                  : mobileTab
                    ? 'Search device, job or IMEI…'
                    : 'Search receipt, note or reference…'
              }
            />
          </div>
          {(mobileTab || listTab) && (
            <div className="w-44">
              <SpatialSelect
                value={filter}
                options={options(filters)}
                onChange={(v) => go(detailId, tab, v)}
              />
            </div>
          )}
          {!listTab && (
            <SpatialDateFilter
              {...dates}
              onChange={(v) => {
                setDates(v);
                setSelected([]);
              }}
            />
          )}
        </div>
        {tab === 'Overview' && matching.length > 0 && (
          <p className={muted + ' px-4 pb-3'}>Overdue balances and open repairs appear first.</p>
        )}
        {tab === 'Reports' && financial && <Report entries={entries} dealers={dealers} />}
        {mobileTab && dealer && financial && (
          <div className={wrap + ' px-4 pb-3'}>
            {['confirm', 'deliver', 'back']
              .filter((t) => financial || t === 'deliver')
              .map((t) => {
                const group = (selected.length ? selectedItems : mobiles).filter((m) => eligible(m, t));
                return (
                  group.length > 0 && (
                    <Button
                      variant="secondary"
                      size="sm"
                      key={t}
                      disabled={group.length > 50 || (!!selected.length && group.length !== selected.length)}
                      onClick={() =>
                        open(
                          t,
                          dealer,
                          group.map((m) => m.id),
                        )
                      }
                    >
                      {t === 'deliver' ? 'Deliver' : actions[t]} ({group.length})
                    </Button>
                  )
                );
              })}
            {!!selected.length && (
              <Button variant="ghost" size="sm" onClick={() => setSelected([])}>
                Clear {selected.length} selected
              </Button>
            )}
          </div>
        )}
        {listTab
          ? matching
              .slice(0, limit)
              .map((d) => <ShopRow dealer={d} key={d.id} financial={financial} open={(d) => go(d.id)} />)
          : mobileTab
            ? mobiles
                .slice(0, limit)
                .map((m) => (
                  <DeviceRow
                    key={m.id}
                    m={m}
                    financial={financial}
                    open={open}
                    choose={dealer && financial && !dealer.archived ? pick : null}
                    selected={selected.includes(m.id)}
                  />
                ))
            : entries.slice(0, limit).map((e) => (
                <div key={e.id} className={row}>
                  <div className="min-w-44 flex-1">
                    <strong>
                      {dealer ? '' : e.dealer.name + ' · '}
                      {e.label}
                    </strong>
                    <p className={muted}>
                      {dateLabel(e.date)} · {e.staff} · {e.number}
                    </p>
                    {tab === 'History' && (
                      <p className={muted}>Recorded {new Date(e.at).toLocaleString('en-IN')}</p>
                    )}
                    {!!e.lines.length && <p className={muted}>{e.lines.length} mobile(s)</p>}
                    <p className="break-words">{[e.note, e.reference].filter(Boolean).join(' · ')}</p>
                  </div>
                  <div className="sm:text-right">
                    <div className="font-semibold">{entryDescription(e)}</div>
                    <div className={muted}>
                      {balance('receive', e.remaining.receive)} · {balance('pay', e.remaining.pay)}
                    </div>
                  </div>
                  <div className={wrap}>
                    {admin &&
                      !e.reversed &&
                      !e.dealer.archived &&
                      !e.reverses &&
                      !!(e.cash || ['discount', 'offset'].includes(e.type)) && (
                        <Button
                          variant="ghost"
                          size="sm"
                          icon={RotateCcw}
                          onClick={() => open('reverse', e.dealer, [], e)}
                        >
                          Reverse
                        </Button>
                      )}
                    {isReceipt(e) && (
                      <Button
                        variant="outline"
                        icon={FileText}
                        size="sm"
                        onClick={() => setSheet({ dealer: e.dealer, entries: [e], receipt: true })}
                      >
                        Receipt
                      </Button>
                    )}
                  </div>
                </div>
              ))}
        {dealer &&
          ['Khata', 'History'].includes(tab) &&
          dealer.legacy
            ?.filter((e) => inRange(e.date, dates))
            .map((e) => (
              <div className={row} key={e.id}>
                <span>
                  {dateLabel(e.date)} · Previous entry · {e.description || e.entry_type}
                </span>
                <span className="ml-auto">
                  {e.debit > 0 ? 'Debit ' : 'Credit '}
                  {money(cents(e.debit || e.credit))}
                </span>
              </div>
            ))}
        {!count && (
          <div className="text-center py-10 px-4 border-t border-[var(--spatial-border)]">
            <BookOpen size={28} className="mx-auto text-[var(--spatial-primary)] mb-3" />
            <h2 className="font-semibold">
              {!dealers.length ? 'Open your first account' : 'No entries found'}
            </h2>
            <p className={muted + ' my-2'}>
              {!dealers.length
                ? 'Add a shop to start tracking devices and payments.'
                : 'Try a different search or date range.'}
            </p>
            {!dealers.length && financial && quick('add', Plus, true)}
          </div>
        )}
        {count > limit && (
          <div className="p-4">
            <Button variant="outline" onClick={() => setLimit(limit + 30)}>
              Show more ({count - limit})
            </Button>
          </div>
        )}
      </div>
      {dialog && (
        <KhataAction
          key={dialog.type}
          {...dialog}
          addPartner={() => setDialog({ type: 'add', defaultKind: 'partner', resume: dialog })}
          dealers={dealers}
          jobs={data.available}
          financial={financial}
          admin={admin}
          onClose={() => setDialog(dialog.resume || null)}
          onSave={save}
        />
      )}
      {sheet && <KhataStatement shop={shop} {...sheet} onClose={() => setSheet(null)} />}
    </div>
  );
}
