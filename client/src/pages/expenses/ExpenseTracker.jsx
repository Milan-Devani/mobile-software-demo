import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import { useSelector } from 'react-redux';
import {
  Wallet,
  ArrowDownLeft,
  ArrowUpRight,
  Search,
  RefreshCw,
  Download,
  Printer,
  Pencil,
  Trash2,
  ExternalLink,
  Wrench,
  Receipt,
  Sparkles,
} from 'lucide-react';
import toast from 'react-hot-toast';
import Swal from 'sweetalert2';
import { expenseService } from '../../services/expenseService';
import { useDebounce } from '../../hooks/useDebounce';
import { useLatestRequest } from '../../hooks/useLatestRequest';
import { Card, EmptyState, TableSkeleton } from '../../components/common/Card';
import { Button } from '../../components/common/Button';
import { SpatialSelect } from '../../components/common/SpatialSelect';
import { SpatialDateFilter } from '../../components/common/SpatialDateFilter';
import { SpatialPagination } from '../../components/common/SpatialPagination';
import { BulkActionBar } from '../../components/common/BulkActionBar';
import { ExpenseEntryModal } from '../../components/expenses/ExpenseEntryModal';
import { ExpenseStatementPrintable } from '../../components/expenses/ExpenseStatementPrintable';
import { formatIndianCurrency, formatInvoiceDate } from '../../utils/billFormatters';

const SOURCE_BADGE = {
  AUTO_KHATA: { label: 'Dealer Khata', className: 'bg-teal-500/10 text-teal-500 border-teal-500/20' },
  AUTO_REPAIR: {
    label: 'Auto: Repair',
    className: 'bg-sky-500/12 text-sky-400 border-sky-500/25',
  },
  AUTO_SALE: {
    label: 'Auto: Sale',
    className: 'bg-purple-500/12 text-purple-400 border-purple-500/25',
  },
  MANUAL: {
    label: 'Manual',
    className: 'bg-slate-500/12 text-slate-300 border-slate-500/25',
  },
};

export const ExpenseTracker = () => {
  const navigate = useNavigate();
  const { user } = useSelector((state) => state.auth);
  const shop = useSelector((state) => state.settings.shop);
  const canDelete = ['admin', 'developer'].includes(user?.role_id);

  const [loading, setLoading] = useState(true);
  const [entries, setEntries] = useState([]);
  const [total, setTotal] = useState(0);
  const [categories, setCategories] = useState([]);
  const [suggestions, setSuggestions] = useState(null);
  const [stats, setStats] = useState({
    total_got: 0,
    total_give: 0,
    net_balance: 0,
    repair_got: 0,
    sale_got: 0,
    manual_got: 0,
    got_count: 0,
    give_count: 0,
  });
  const [filteredSummary, setFilteredSummary] = useState({
    total_got: 0,
    total_give: 0,
    net_balance: 0,
    count: 0,
  });

  // Filters & Pagination
  const [search, setSearch] = useState('');
  const debouncedSearch = useDebounce(search, 300);
  const [entryTypeFilter, setEntryTypeFilter] = useState('ALL');
  const [sourceFilter, setSourceFilter] = useState('ALL');
  const [categoryFilter, setCategoryFilter] = useState('ALL');
  const [paymentModeFilter, setPaymentModeFilter] = useState('ALL');
  const [datePreset, setDatePreset] = useState('ALL');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);

  // Modal & Print
  const [modalOpen, setModalOpen] = useState(false);
  const [modalDefaultType, setModalDefaultType] = useState('GIVE');
  const [editingEntry, setEditingEntry] = useState(null);
  const [printData, setPrintData] = useState(null);
  const [printedAt, setPrintedAt] = useState(() => new Date().toISOString());

  // Bulk Selection (Manual entries)
  const [selectedIds, setSelectedIds] = useState([]);
  const [isBulkDeleting, setIsBulkDeleting] = useState(false);

  const beginRequest = useLatestRequest();

  const query = useMemo(() => ({
    search: debouncedSearch,
    entryType: entryTypeFilter,
    sourceType: sourceFilter,
    category: categoryFilter,
    paymentMode: paymentModeFilter,
    startDate,
    endDate,
    page,
    limit: pageSize,
  }), [debouncedSearch, entryTypeFilter, sourceFilter, categoryFilter, paymentModeFilter, startDate, endDate, page, pageSize]);

  const [loadedQuery, setLoadedQuery] = useState(null);
  const [reloadCount, setReloadCount] = useState(0);
  const [loadError, setLoadError] = useState('');
  const refreshEntries = useCallback(() => setReloadCount(count => count + 1), []);

  useEffect(() => {
    const isLatest = beginRequest();
    setLoading(true);
    setLoadError('');
    expenseService.getEntries(query).then(res => {
      if (!isLatest()) return;
      const count = res?.total || 0;
      const lastPage = Math.max(1, Math.ceil(count / query.limit));
      if (query.page > lastPage) {
        setPage(lastPage);
        return;
      }
      setEntries(res?.entries || []);
      setTotal(count);
      if (Array.isArray(res?.categories)) setCategories(res.categories);
      if (res?.suggestions) setSuggestions(res.suggestions);
      if (res?.stats) setStats(res.stats);
      if (res?.filtered_summary) setFilteredSummary(res.filtered_summary);
      setLoadedQuery(query);
    }).catch(err => {
      if (!isLatest()) return;
      const message = err.message || 'Failed to load expense & cash entries.';
      setLoadError(message);
      toast.error(message);
    }).finally(() => {
      if (isLatest()) setLoading(false);
    });
    return () => { beginRequest(); };
  }, [query, reloadCount, beginRequest]);

  const categoryOptions = useMemo(() => {
    return [
      { value: 'ALL', label: 'All Categories' },
      ...categories.map((c) => ({ value: c, label: c })),
    ];
  }, [categories]);

  const deletablePageEntries = useMemo(
    () => entries.filter((entry) => !entry.is_auto),
    [entries]
  );

  const isAllPageSelected =
    deletablePageEntries.length > 0 &&
    deletablePageEntries.every((entry) => selectedIds.includes(entry.id));

  const handleSelectAll = (e) => {
    const pageIds = deletablePageEntries.map((entry) => entry.id);
    if (pageIds.length === 0) return;
    if (e.target.checked) {
      setSelectedIds((prev) => Array.from(new Set([...prev, ...pageIds])));
    } else {
      const pageIdSet = new Set(pageIds);
      setSelectedIds((prev) => prev.filter((id) => !pageIdSet.has(id)));
    }
  };

  const handleToggleSelect = (entry) => {
    if (!entry || entry.is_auto) return;
    setSelectedIds((prev) =>
      prev.includes(entry.id)
        ? prev.filter((id) => id !== entry.id)
        : [...prev, entry.id]
    );
  };

  const openGiveModal = () => {
    setEditingEntry(null);
    setModalDefaultType('GIVE');
    setModalOpen(true);
  };

  const openGotModal = () => {
    setEditingEntry(null);
    setModalDefaultType('GOT');
    setModalOpen(true);
  };

  const handleEditEntry = (entry) => {
    setEditingEntry(entry);
    setModalDefaultType(entry.entry_type || 'GIVE');
    setModalOpen(true);
  };

  const handleDeleteEntry = async (entry) => {
    const confirm = await Swal.fire({
      title: 'Delete Entry?',
      text: `Remove "${entry.category}" (${formatIndianCurrency(entry.amount, true)})? Totals will update immediately.`,
      icon: 'warning',
      showCancelButton: true,
      confirmButtonColor: '#e11d48',
      cancelButtonColor: '#64748b',
      confirmButtonText: 'Yes, Delete',
    });
    if (!confirm.isConfirmed) return;

    try {
      await expenseService.deleteEntry(entry.id);
      toast.success('Entry deleted.');
      setSelectedIds((prev) => prev.filter((id) => id !== entry.id));
      refreshEntries();
    } catch (err) {
      toast.error(err.message || 'Failed to delete entry.');
    }
  };

  const handleBulkDelete = async () => {
    if (selectedIds.length === 0 || isBulkDeleting) return;

    const confirm = await Swal.fire({
      title: `Delete ${selectedIds.length} Selected Entries?`,
      text: 'This will permanently remove the selected manual entries and recalculate your cash balance immediately.',
      icon: 'warning',
      showCancelButton: true,
      confirmButtonColor: '#e11d48',
      cancelButtonColor: '#64748b',
      confirmButtonText: `Yes, Delete (${selectedIds.length})`,
      cancelButtonText: 'Cancel',
    });
    if (!confirm.isConfirmed) return;

    try {
      setIsBulkDeleting(true);
      const res = await expenseService.bulkDeleteEntries(selectedIds);
      toast.success(res?.message || `${selectedIds.length} entry(s) deleted.`);
      setSelectedIds([]);
      refreshEntries();
    } catch (err) {
      toast.error(err.message || 'Failed to delete selected entries.');
    } finally {
      setIsBulkDeleting(false);
    }
  };

  const handleExportCsv = async () => {
    try {
      const full = await expenseService.getAllEntries(query);
      const rows = full?.entries || [];
      if (rows.length === 0) {
        toast('No entries to export.', { icon: 'ℹ️' });
        return;
      }
      const headers = ['Transaction ID', 'Date', 'Type', 'Source', 'Category', 'Description', 'Reference', 'Payment Mode', 'Got Money (Rs)', 'Give Money (Rs)'];
      const csvRows = rows.map((r) => [
        `"${String(r.transaction_id || '').replace(/"/g, '""')}"`,
        `"${formatInvoiceDate(r.entry_date || r.created_at)}"`,
        `"${r.entry_type === 'GOT' ? 'Got Money (Credit)' : 'Give Money (Debit)'}"`,
        `"${r.source_type === 'AUTO_KHATA' ? 'Dealer Khata' : r.source_type === 'AUTO_REPAIR' ? 'Auto Repair' : r.source_type === 'AUTO_SALE' ? 'Auto Sale' : 'Manual'}"`,
        `"${String(r.category || '').replace(/"/g, '""')}"`,
        `"${String(r.description || '').replace(/"/g, '""')}"`,
        `"${String(r.reference_no || '').replace(/"/g, '""')}"`,
        `"${r.payment_mode || 'CASH'}"`,
        r.entry_type === 'GOT' ? r.amount : 0,
        r.entry_type === 'GIVE' ? r.amount : 0,
      ]);
      const csv = [headers.join(','), ...csvRows.map((row) => row.join(','))].join('\n');
      const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `Expense_Cashbook_${new Date().toISOString().split('T')[0]}.csv`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    } catch {
      toast.error('Failed to export CSV.');
    }
  };

  const handlePrint = async () => {
    try {
      const full = await expenseService.getAllEntries(query);
      setPrintData({ entries: full.entries, summary: full.filtered_summary, startDate, endDate });
      setPrintedAt(new Date().toISOString());
      setTimeout(() => {
        window.print();
        setPrintData(null);
      }, 120);
    } catch {
      toast.error('Could not load the complete statement. Please try again.');
    }
  };

  return (
    <>
      <div className="space-y-5 spatial-tab-pane pb-12 print:hidden">
        {/* Page Header + Prominent Got Money / Give Money Buttons */}
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-2xl bg-sky-500/12 border border-sky-500/25 text-sky-400 flex items-center justify-center shrink-0">
              <Wallet className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h1 className="text-xl sm:text-2xl font-bold text-[var(--spatial-text-title)] tracking-tight truncate">
                Expense & Cash Tracker
              </h1>
              <p className="text-xs text-[var(--spatial-text-muted)] mt-0.5 flex items-center gap-1.5 flex-wrap">
                <span>Track daily Got Money (Credit) & Give Money (Expenses)</span>
                <span className="inline-flex items-center gap-1 text-emerald-400 font-semibold">
                  <Sparkles className="w-3 h-3" /> Mobile Repairs & Sales auto-credit here
                </span>
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            <Button
              type="button"
              variant="primary"
              size="sm"
              icon={ArrowDownLeft}
              onClick={openGotModal}
              className="!bg-emerald-600 hover:!bg-emerald-500 border-emerald-500"
            >
              Got Money
            </Button>

            <Button
              type="button"
              variant="primary"
              size="sm"
              icon={ArrowUpRight}
              onClick={openGiveModal}
              className="!bg-rose-600 hover:!bg-rose-500 border-rose-500"
            >
              Give Money
            </Button>

            <Button
              loadingText="Refreshing…"
              type="button"
              variant="secondary"
              size="sm"
              icon={RefreshCw}
              onClick={refreshEntries}
              loading={loading}
              title="Refresh"
            >
              <span className="hidden sm:inline">Refresh</span>
            </Button>

            <Button
              loadingText="Exporting…"
              type="button"
              variant="secondary"
              size="sm"
              icon={Download}
              onClick={handleExportCsv}
              title="Export CSV"
            >
              <span className="hidden sm:inline">CSV</span>
            </Button>

            <Button
              loadingText="Preparing print…"
              type="button"
              variant="secondary"
              size="sm"
              icon={Printer}
              onClick={handlePrint}
              title="Print Report"
            >
              <span className="hidden sm:inline">Print</span>
            </Button>
          </div>
        </div>

        {/* 4 Professional KPI Summary Cards */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <div className="p-4 rounded-2xl bg-[var(--spatial-bg-card)] border border-[var(--spatial-border)]">
            <span className="text-[10px] font-bold uppercase tracking-wider text-emerald-400 flex items-center justify-between">
              <span>Got Money (Credit)</span>
              <ArrowDownLeft className="w-3.5 h-3.5" />
            </span>
            <div className="text-lg sm:text-xl font-bold font-mono tabular-nums text-emerald-400 mt-1">
              {formatIndianCurrency(stats.total_got, true)}
            </div>
            <p className="text-[10px] text-[var(--spatial-text-muted)] mt-1 truncate">
              Repairs {formatIndianCurrency(stats.repair_got, true)} • Sales{' '}
              {formatIndianCurrency(stats.sale_got, true)}
            </p>
          </div>

          <div className="p-4 rounded-2xl bg-[var(--spatial-bg-card)] border border-[var(--spatial-border)]">
            <span className="text-[10px] font-bold uppercase tracking-wider text-rose-400 flex items-center justify-between">
              <span>Give Money (Expenses)</span>
              <ArrowUpRight className="w-3.5 h-3.5" />
            </span>
            <div className="text-lg sm:text-xl font-bold font-mono tabular-nums text-rose-400 mt-1">
              {formatIndianCurrency(stats.total_give, true)}
            </div>
            <p className="text-[10px] text-[var(--spatial-text-muted)] mt-1">
              {stats.give_count} expense entry(s)
            </p>
          </div>

          <div className="p-4 rounded-2xl bg-[var(--spatial-bg-card)] border border-[var(--spatial-border)]">
            <span className="text-[10px] font-bold uppercase tracking-wider text-sky-400 block">
              Net Cash Balance
            </span>
            <div
              className={`text-lg sm:text-xl font-bold font-mono tabular-nums mt-1 ${
                stats.net_balance >= 0 ? 'text-[var(--spatial-text-title)]' : 'text-rose-400'
              }`}
            >
              {stats.net_balance < 0
                ? `-${formatIndianCurrency(Math.abs(stats.net_balance), true)}`
                : formatIndianCurrency(stats.net_balance, true)}
            </div>
            <p className="text-[10px] text-[var(--spatial-text-muted)] mt-1">
              {stats.net_balance >= 0 ? 'Surplus (Got − Give)' : 'Deficit (Expenses > Income)'}
            </p>
          </div>

          <div className="p-4 rounded-2xl bg-[var(--spatial-bg-card)] border border-[var(--spatial-border)]">
            <span className="text-[10px] font-bold uppercase tracking-wider text-amber-400 block">
              Filtered Period Net
            </span>
            <div
              className={`text-lg sm:text-xl font-bold font-mono tabular-nums mt-1 ${
                filteredSummary.net_balance >= 0 ? 'text-emerald-400' : 'text-rose-400'
              }`}
            >
              {filteredSummary.net_balance < 0
                ? `-${formatIndianCurrency(Math.abs(filteredSummary.net_balance), true)}`
                : formatIndianCurrency(filteredSummary.net_balance, true)}
            </div>
            <p className="text-[10px] text-[var(--spatial-text-muted)] mt-1 truncate">
              {filteredSummary.count} entries • Got {formatIndianCurrency(filteredSummary.total_got, true)} / Give{' '}
              {formatIndianCurrency(filteredSummary.total_give, true)}
            </p>
          </div>
        </div>

        {/* Unified Got Money & Give Money Ledger Card */}
        <Card
          title="Got Money & Give Money Ledger"
          subtitle="All shop expenses alongside automatic credits from Mobile Repairs and Item Sales"
          bodyClassName="p-4 sm:p-5 space-y-4"
        >
          {/* Filter Bar */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-2.5">
            <div className="relative lg:col-span-2">
              <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-[var(--spatial-text-muted)]" />
              <input
                type="text"
                value={search}
                onChange={(e) => {
                  setSearch(e.target.value);
                  setPage(1);
                  setSelectedIds([]);
                }}
                placeholder="Search Txn ID, category, customer, job, bill, notes..."
                className="w-full pl-9 pr-3 py-2 spatial-input rounded-xl text-xs"
              />
            </div>

            <SpatialSelect
              value={entryTypeFilter}
              onChange={(val) => {
                setEntryTypeFilter(val);
                setPage(1);
                setSelectedIds([]);
              }}
              options={[
                { value: 'ALL', label: 'All Entries (Got & Give)' },
                { value: 'GOT', label: 'Got Money (Credit)' },
                { value: 'GIVE', label: 'Give Money (Debit)' },
              ]}
            />

            <SpatialSelect
              value={sourceFilter}
              onChange={(val) => {
                setSourceFilter(val);
                setPage(1);
                setSelectedIds([]);
              }}
              options={[
                { value: 'ALL', label: 'All Sources' },
                { value: 'MANUAL', label: 'Manual Entries' },
                { value: 'AUTO_KHATA', label: 'Dealer Khata' },
                { value: 'AUTO_REPAIR', label: 'Auto: Mobile Repair' },
                { value: 'AUTO_SALE', label: 'Auto: Item Sale' },
              ]}
            />

            <SpatialSelect
              value={categoryFilter}
              onChange={(val) => {
                setCategoryFilter(val);
                setPage(1);
                setSelectedIds([]);
              }}
              options={categoryOptions}
              searchable
              searchPlaceholder="Filter category..."
            />

            <SpatialDateFilter
              preset={datePreset}
              startDate={startDate}
              endDate={endDate}
              onChange={({ preset, startDate: s, endDate: e }) => {
                setDatePreset(preset || 'ALL');
                setStartDate(s || '');
                setEndDate(e || '');
                setPage(1);
                setSelectedIds([]);
              }}
            />
          </div>

          {/* Secondary Mode Pills */}
          <div className="flex items-center gap-1.5 flex-wrap text-[11px]">
            <span className="text-[var(--spatial-text-muted)] font-semibold mr-1">Mode:</span>
            {['ALL', 'CASH', 'UPI', 'BANK_TRANSFER', 'CARD'].map((mode) => (
              <button
                key={mode}
                type="button"
                onClick={() => {
                  setPaymentModeFilter(mode);
                  setPage(1);
                  setSelectedIds([]);
                }}
                className={`px-2.5 py-1 rounded-lg font-semibold border transition-all cursor-pointer ${
                  paymentModeFilter === mode
                    ? 'bg-[#0071e3]/15 text-[#0a84ff] border-[#0a84ff]/40'
                    : 'bg-[var(--spatial-bg-card-subtle)] text-[var(--spatial-text-muted)] border-[var(--spatial-border)] hover:text-[var(--spatial-text-title)]'
                }`}
              >
                {mode === 'ALL' ? 'All Modes' : mode.replace('_', ' ')}
              </button>
            ))}
          </div>

          {loadError && <p role="alert" className="p-3 text-sm">{loadError} Use Refresh to try again.</p>}
          <div aria-busy={loading} inert={loading || Boolean(loadError)}>
          {canDelete && (
            <BulkActionBar
              selectedCount={selectedIds.length}
              onClearSelection={() => setSelectedIds([])}
              onBulkDelete={handleBulkDelete}
              deleteLabel={
                isBulkDeleting
                  ? 'Deleting...'
                  : `Delete Selected (${selectedIds.length})`
              }
            />
          )}

          {loadedQuery !== query ? (
            loadError ? null : <TableSkeleton rows={6} columns={8} />
          ) : entries.length === 0 ? (
            <EmptyState
              icon={Wallet}
              title="No Entries Found"
              description="Click 'Give Money' to record an expense like Shop Rent or Nasto, or 'Got Money' to add cash income. Repairs and Sales appear here automatically."
              actionLabel="Add Give Money Entry"
              onAction={openGiveModal}
            />
          ) : (
            <>
              {/* Desktop & Tablet Professional Table */}
              <div className="hidden md:block overflow-x-auto table-scrollbar rounded-xl border border-[var(--spatial-border)]">
                <table className="w-full text-left text-xs">
                  <thead className="bg-[var(--spatial-bg-card-subtle)] border-b border-[var(--spatial-border)] text-[var(--spatial-text-muted)] uppercase text-[10px] font-bold whitespace-nowrap">
                    <tr>
                      {canDelete && (
                        <th className="px-3 py-3 w-10 text-center">
                          <input
                            type="checkbox"
                            checked={isAllPageSelected}
                            disabled={deletablePageEntries.length === 0}
                            onChange={handleSelectAll}
                            className="w-4 h-4 rounded border-[var(--spatial-border)] accent-[#0071e3] cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                            title={
                              deletablePageEntries.length > 0
                                ? 'Select all manual entries on this page'
                                : 'Only auto-synced entries on this page'
                            }
                          />
                        </th>
                      )}
                      <th className="px-4 py-3">Txn ID</th>
                      <th className="px-4 py-3">Date</th>
                      <th className="px-4 py-3">Type</th>
                      <th className="px-4 py-3">Category & Details</th>
                      <th className="px-4 py-3">Source</th>
                      <th className="px-4 py-3">Mode</th>
                      <th className="px-4 py-3 text-right">Credit (₹)</th>
                      <th className="px-4 py-3 text-right">Debit (₹)</th>
                      <th className="px-4 py-3 text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--spatial-border)]">
                    {entries.map((entry) => {
                      const isGot = entry.entry_type === 'GOT';
                      const srcMeta = SOURCE_BADGE[entry.source_type] || SOURCE_BADGE.MANUAL;
                      const isSelected = !entry.is_auto && selectedIds.includes(entry.id);
                      return (
                        <tr
                          key={entry.id}
                          className={`transition-colors ${
                            isSelected
                              ? 'bg-sky-500/10'
                              : 'hover:bg-[var(--spatial-bg-card-subtle)]'
                          }`}
                        >
                          {canDelete && (
                            <td className="px-3 py-3 text-center">
                              <input
                                type="checkbox"
                                checked={isSelected}
                                disabled={entry.is_auto}
                                onChange={() => handleToggleSelect(entry)}
                                className="w-4 h-4 rounded border-[var(--spatial-border)] accent-[#0071e3] cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed"
                                title={
                                  entry.is_auto
                                    ? 'Auto-synced entry (manage from Repair Job or Sales Bill)'
                                    : 'Select entry for bulk delete'
                                }
                              />
                            </td>
                          )}

                          <td className="px-4 py-3 whitespace-nowrap">
                            <span className="inline-flex items-center px-2 py-0.5 rounded-md font-mono text-[11px] font-bold bg-[var(--spatial-bg-card-subtle)] border border-[var(--spatial-border)] text-[var(--spatial-text-title)] select-all">
                              {entry.transaction_id || '—'}
                            </span>
                          </td>

                          <td className="px-4 py-3 font-mono text-[11px] text-[var(--spatial-text-muted)] whitespace-nowrap">
                            {formatInvoiceDate(entry.entry_date || entry.created_at)}
                          </td>

                          <td className="px-4 py-3 whitespace-nowrap">
                            <span
                              className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[10px] font-bold border ${
                                isGot
                                  ? 'bg-emerald-500/15 text-emerald-400 border-emerald-500/30'
                                  : 'bg-rose-500/15 text-rose-400 border-rose-500/30'
                              }`}
                            >
                              {isGot ? (
                                <ArrowDownLeft className="w-3 h-3" />
                              ) : (
                                <ArrowUpRight className="w-3 h-3" />
                              )}
                              <span>{isGot ? 'GOT MONEY' : 'GIVE MONEY'}</span>
                            </span>
                          </td>

                          <td className="px-4 py-3 max-w-sm">
                            <div className="font-bold text-[var(--spatial-text-title)] flex items-center gap-1.5">
                              {entry.source_type === 'AUTO_REPAIR' && (
                                <Wrench className="w-3.5 h-3.5 text-sky-400 shrink-0" />
                              )}
                              {entry.source_type === 'AUTO_SALE' && (
                                <Receipt className="w-3.5 h-3.5 text-purple-400 shrink-0" />
                              )}
                              <span>{entry.category}</span>
                            </div>
                            {entry.description && (
                              <p className="text-[11px] text-[var(--spatial-text-body)] mt-0.5 line-clamp-2">
                                {entry.description}
                              </p>
                            )}
                            {entry.reference_no && (
                              <span className="text-[10px] font-mono text-sky-400 block mt-0.5">
                                Ref: {entry.reference_no}
                              </span>
                            )}
                          </td>

                          <td className="px-4 py-3 whitespace-nowrap">
                            <span
                              className={`px-2 py-0.5 rounded-md text-[10px] font-bold border ${srcMeta.className}`}
                            >
                              {srcMeta.label}
                            </span>
                          </td>

                          <td className="px-4 py-3 whitespace-nowrap">
                            <span className="px-2 py-0.5 rounded-md text-[10px] font-semibold bg-[var(--spatial-bg-card-subtle)] border border-[var(--spatial-border)] text-[var(--spatial-text-title)]">
                              {entry.payment_mode || 'CASH'}
                            </span>
                          </td>

                          <td className="px-4 py-3 text-right font-mono font-bold tabular-nums text-emerald-400 whitespace-nowrap">
                            {isGot ? `+${formatIndianCurrency(entry.amount, true)}` : '—'}
                          </td>

                          <td className="px-4 py-3 text-right font-mono font-bold tabular-nums text-rose-400 whitespace-nowrap">
                            {!isGot ? `-${formatIndianCurrency(entry.amount, true)}` : '—'}
                          </td>

                          <td className="px-4 py-3 text-right whitespace-nowrap">
                            {entry.is_auto ? (
                              entry.link_path ? (
                                <button
                                  type="button"
                                  onClick={() => navigate(entry.link_path)}
                                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-semibold text-sky-400 hover:bg-sky-500/10 cursor-pointer"
                                  title="View Source Record"
                                >
                                  <span>View</span>
                                  <ExternalLink className="w-3 h-3" />
                                </button>
                              ) : (
                                <span className="text-[10px] text-[var(--spatial-text-muted)]">Auto</span>
                              )
                            ) : (
                              <div className="inline-flex items-center gap-1">
                                <button
                                  type="button"
                                  onClick={() => handleEditEntry(entry)}
                                  className="p-1.5 rounded-lg text-[var(--spatial-text-muted)] hover:text-sky-400 hover:bg-sky-500/10 cursor-pointer"
                                  title="Edit Entry"
                                >
                                  <Pencil className="w-3.5 h-3.5" />
                                </button>
                                {canDelete && (
                                  <Button
                                    variant="unstyled"
                                    type="button"
                                    onClick={() => handleDeleteEntry(entry)}
                                    className="p-1.5 rounded-lg text-[var(--spatial-text-muted)] hover:text-rose-400 hover:bg-rose-500/10 cursor-pointer"
                                    title="Delete Entry"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </Button>
                                )}
                              </div>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              {/* Mobile Card Layout */}
              <div className="md:hidden space-y-2.5">
                {canDelete && deletablePageEntries.length > 0 && (
                  <label className="flex items-center justify-between px-3 py-2 rounded-xl bg-[var(--spatial-bg-card-subtle)] border border-[var(--spatial-border)] text-xs cursor-pointer select-none">
                    <span className="font-semibold text-[var(--spatial-text-title)] flex items-center gap-2">
                      <input
                        type="checkbox"
                        checked={isAllPageSelected}
                        onChange={handleSelectAll}
                        className="w-4 h-4 rounded border-[var(--spatial-border)] accent-[#0071e3] cursor-pointer"
                      />
                      Select All Manual Entries ({deletablePageEntries.length})
                    </span>
                    {selectedIds.length > 0 && (
                      <span className="text-[11px] font-mono font-bold text-[#0a84ff]">
                        {selectedIds.length} selected
                      </span>
                    )}
                  </label>
                )}

                {entries.map((entry) => {
                  const isGot = entry.entry_type === 'GOT';
                  const srcMeta = SOURCE_BADGE[entry.source_type] || SOURCE_BADGE.MANUAL;
                  const isSelected = !entry.is_auto && selectedIds.includes(entry.id);
                  return (
                    <div
                      key={entry.id}
                      className={`p-3.5 rounded-xl border space-y-2 text-xs transition-colors ${
                        isSelected
                          ? 'bg-sky-500/10 border-sky-500/50'
                          : 'bg-[var(--spatial-bg-card-subtle)] border-[var(--spatial-border)]'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0 space-y-0.5 flex items-start gap-2.5">
                          {canDelete && (
                            <input
                              type="checkbox"
                              checked={isSelected}
                              disabled={entry.is_auto}
                              onChange={() => handleToggleSelect(entry)}
                              className="mt-0.5 w-4 h-4 rounded border-[var(--spatial-border)] accent-[#0071e3] shrink-0 cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed"
                            />
                          )}
                          <div className="min-w-0 space-y-0.5">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <span className="px-1.5 py-0.5 rounded font-mono text-[10px] font-bold bg-[var(--spatial-bg-card)] border border-[var(--spatial-border)] text-[var(--spatial-text-title)]">
                                {entry.transaction_id || '—'}
                              </span>
                              <span
                                className={`px-2 py-0.5 rounded-full text-[9px] font-bold border ${
                                  isGot
                                    ? 'bg-emerald-500/15 text-emerald-400 border-emerald-500/30'
                                    : 'bg-rose-500/15 text-rose-400 border-rose-500/30'
                                }`}
                              >
                                {isGot ? 'GOT MONEY' : 'GIVE MONEY'}
                              </span>
                              <span className={`px-1.5 py-0.5 rounded text-[9px] font-bold border ${srcMeta.className}`}>
                                {srcMeta.label}
                              </span>
                            </div>
                            <div className="font-bold text-sm text-[var(--spatial-text-title)] pt-0.5">
                              {entry.category}
                            </div>
                          </div>
                        </div>

                        <div className="text-right shrink-0">
                          <div
                            className={`font-mono font-bold text-sm ${
                              isGot ? 'text-emerald-400' : 'text-rose-400'
                            }`}
                          >
                            {isGot ? '+' : '-'}
                            {formatIndianCurrency(entry.amount, true)}
                          </div>
                          <span className="text-[10px] font-mono text-[var(--spatial-text-muted)]">
                            {entry.payment_mode || 'CASH'}
                          </span>
                        </div>
                      </div>

                      {entry.description && (
                        <p className="text-[11px] text-[var(--spatial-text-body)]">{entry.description}</p>
                      )}

                      <div className="flex items-center justify-between pt-2 border-t border-[var(--spatial-border)] text-[11px]">
                        <span className="font-mono text-[var(--spatial-text-muted)]">
                          {formatInvoiceDate(entry.entry_date || entry.created_at)}
                          {entry.reference_no ? ` • ${entry.reference_no}` : ''}
                        </span>
                        {entry.is_auto ? (
                          entry.link_path && (
                            <button
                              type="button"
                              onClick={() => navigate(entry.link_path)}
                              className="text-sky-400 font-semibold inline-flex items-center gap-1 cursor-pointer"
                            >
                              <span>View Source</span>
                              <ExternalLink className="w-3 h-3" />
                            </button>
                          )
                        ) : (
                          <div className="flex items-center gap-3">
                            <button
                              type="button"
                              onClick={() => handleEditEntry(entry)}
                              className="text-sky-400 font-semibold cursor-pointer"
                            >
                              Edit
                            </button>
                            {canDelete && (
                              <Button
                                variant="unstyled"
                                loadingText="Deleting…"
                                type="button"
                                onClick={() => handleDeleteEntry(entry)}
                                className="text-rose-400 font-semibold cursor-pointer"
                              >
                                Delete
                              </Button>
                            )}
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>

              {total > 0 && (
                <SpatialPagination
                  currentPage={page}
                  totalPages={Math.ceil(total / pageSize) || 1}
                  totalItems={total}
                  pageSize={pageSize}
                  pageSizeOptions={[15, 20, 50, 100]}
                  onPageChange={setPage}
                  onPageSizeChange={(newSize) => {
                    setPageSize(newSize);
                    setPage(1);
                  }}
                />
              )}
            </>
          )}
          </div>
        </Card>

        {/* Give / Got Money Modal */}
        <ExpenseEntryModal
          isOpen={modalOpen}
          onClose={() => setModalOpen(false)}
          defaultType={modalDefaultType}
          editEntry={editingEntry}
          suggestions={suggestions}
          onSaved={refreshEntries}
        />
      </div>

      {/* Print Statement */}
      <ExpenseStatementPrintable
        shop={shop}
        entries={printData?.entries || entries}
        summary={printData?.summary || filteredSummary}
        startDate={printData?.startDate ?? startDate}
        endDate={printData?.endDate ?? endDate}
        printedAt={printedAt}
      />
    </>
  );
};
