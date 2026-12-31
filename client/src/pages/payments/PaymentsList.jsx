import React, { useState, useEffect, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  IndianRupee,
  Search,
  ExternalLink,
  Trash2,
  RefreshCw,
  X,
} from 'lucide-react';
import toast from 'react-hot-toast';
import Swal from 'sweetalert2';
import { useDebounce } from '../../hooks/useDebounce';
import { paymentService } from '../../services/paymentService';
import { Card, EmptyState, TableSkeleton } from '../../components/common/Card';
import { Button } from '../../components/common/Button';
import { SpatialPagination } from '../../components/common/SpatialPagination';
import { SpatialSelect } from '../../components/common/SpatialSelect';
import { SpatialDateFilter } from '../../components/common/SpatialDateFilter';
import { BulkActionBar } from '../../components/common/BulkActionBar';
import { useLatestRequest } from '../../hooks/useLatestRequest';

export const PaymentsList = () => {
  const navigate = useNavigate();
  const [payments, setPayments] = useState([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [methodFilter, setMethodFilter] = useState('ALL');
  const [datePreset, setDatePreset] = useState('ALL');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [search, setSearch] = useState('');
  const debouncedSearch = useDebounce(search, 500);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  const [selectedIds, setSelectedIds] = useState([]);
  const [isBulkDeleting, setIsBulkDeleting] = useState(false);
  const [stats, setStats] = useState({
    totalAmount: 0,
    cashTotal: 0,
    cardTotal: 0,
    upiTotal: 0,
  });

  const beginPaymentsRequest = useLatestRequest();
  const fetchPayments = useCallback(async () => {
    const isLatest = beginPaymentsRequest();
    try {
      setLoading(true);
      const params = {
        method: methodFilter,
        search: debouncedSearch,
        limit: pageSize,
        offset: (page - 1) * pageSize,
      };
      if (startDate) params.startDate = startDate;
      if (endDate) params.endDate = endDate;

      const res = await paymentService.getPayments(params);
      if (!isLatest()) return;

      setPayments(res.payments || []);
      setTotal(res.total ?? (res.payments ? res.payments.length : 0));
      if (res.stats) {
        setStats(res.stats);
      }
    } catch (err) {
      if (!isLatest()) return;
      toast.error('Failed to load payments ledger');
    } finally {
      if (isLatest()) setLoading(false);
    }
  }, [methodFilter, debouncedSearch, page, pageSize, startDate, endDate, beginPaymentsRequest]);

  useEffect(() => {
    fetchPayments();
  }, [fetchPayments]);

  const handleDateFilterChange = ({ preset, startDate: s, endDate: e }) => {
    setDatePreset(preset || 'ALL');
    setStartDate(s || '');
    setEndDate(e || '');
    setPage(1);
    setSelectedIds([]);
  };

  // Reset page to 1 when filters change
  const handleFilterChange = (newMethod) => {
    setMethodFilter(newMethod);
    setPage(1);
    setSelectedIds([]);
  };

  const handleSearchChange = (e) => {
    setSearch(e.target.value);
    setPage(1);
    setSelectedIds([]);
  };

  // Selection handlers
  const handleSelectAll = (e) => {
    if (e.target.checked) {
      const pageIds = payments.map((p) => p.id);
      setSelectedIds(Array.from(new Set([...selectedIds, ...pageIds])));
    } else {
      const pageIdSet = new Set(payments.map((p) => p.id));
      setSelectedIds(selectedIds.filter((id) => !pageIdSet.has(id)));
    }
  };

  const handleToggleSelect = (id) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  const isAllCurrentPageSelected =
    payments.length > 0 && payments.every((p) => selectedIds.includes(p.id));

  // Single delete
  const handleDeletePayment = async (payment) => {
    const result = await Swal.fire({
      title: 'Delete Payment Record?',
      text: `Remove receipt "${payment.payment_number}" (₹${Number(payment.amount).toFixed(2)})? The job balance will be automatically recalculated.`,
      icon: 'warning',
      showCancelButton: true,
      confirmButtonColor: '#e11d48',
      cancelButtonColor: '#64748b',
      confirmButtonText: 'Yes, Delete',
      cancelButtonText: 'Cancel',
      background: 'var(--spatial-card-bg, #0f172a)',
      color: 'var(--spatial-text-title, #f8fafc)',
    });

    if (result.isConfirmed) {
      try {
        await paymentService.deletePayment(payment.id);
        toast.success(`Payment ${payment.payment_number} deleted`);
        setSelectedIds((prev) => prev.filter((id) => id !== payment.id));
        await fetchPayments();
      } catch (err) {
        toast.error(err.message || 'Failed to delete payment');
      }
    }
  };

  // Bulk delete
  const handleBulkDelete = async () => {
    if (selectedIds.length === 0) return;

    const result = await Swal.fire({
      title: `Delete ${selectedIds.length} Payment Receipts?`,
      text: 'This will permanently remove the selected payment records and recalculate all corresponding job balances.',
      icon: 'warning',
      showCancelButton: true,
      confirmButtonColor: '#e11d48',
      cancelButtonColor: '#64748b',
      confirmButtonText: `Delete ${selectedIds.length} Payments`,
      cancelButtonText: 'Cancel',
      background: 'var(--spatial-card-bg, #0f172a)',
      color: 'var(--spatial-text-title, #f8fafc)',
    });

    if (result.isConfirmed) {
      try {
        setIsBulkDeleting(true);
        const res = await paymentService.bulkDeletePayments(selectedIds);
        toast.success(res.message || `Deleted ${selectedIds.length} payments`);
        setSelectedIds([]);
        await fetchPayments();
      } catch (err) {
        toast.error(err.message || 'Failed to delete selected payments');
      } finally {
        setIsBulkDeleting(false);
      }
    }
  };

  const totalPages = Math.ceil(total / pageSize) || 1;

  return (
    <div className="space-y-6 w-full pb-16">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-2xl sm:text-3xl font-bold text-[var(--spatial-text-title)] tracking-tight">
            Payment Ledger & Receipts
          </h2>
          <p className="text-xs text-[var(--spatial-text-muted)] mt-1">
            Historical ledger of all payments collected for repairs, deposits, and component sales
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button
            loadingText="Refreshing…"
            variant="outline"
            icon={RefreshCw}
            size="sm"
            onClick={fetchPayments}
            loading={loading}
          >
            Refresh
          </Button>
        </div>
      </div>

      {/* Summary KPI Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="spatial-card p-4 rounded-2xl">
          <p className="text-[11px] font-bold text-[var(--spatial-text-muted)] uppercase tracking-wider">
            Filtered Total
          </p>
          <p className="text-2xl font-bold text-[var(--spatial-text-title)] font-mono tabular-nums mt-1">
            ₹{Number(stats.totalAmount || 0).toLocaleString('en-IN', { minimumFractionDigits: 2 })}
          </p>
          <p className="text-[11px] text-[var(--spatial-text-muted)] mt-1">
            {total} total transaction{total === 1 ? '' : 's'}
          </p>
        </div>
        <div className="spatial-card p-4 rounded-2xl border-emerald-500/20 bg-emerald-500/5">
          <p className="text-[11px] font-bold text-emerald-600 dark:text-emerald-400 uppercase tracking-wider">
            Cash Collected
          </p>
          <p className="text-2xl font-bold text-emerald-600 dark:text-emerald-400 font-mono tabular-nums mt-1">
            ₹{Number(stats.cashTotal || 0).toLocaleString('en-IN', { minimumFractionDigits: 2 })}
          </p>
        </div>
        <div className="spatial-card p-4 rounded-2xl border-apple-blue/20 bg-apple-blue/5">
          <p className="text-[11px] font-bold text-apple-blue uppercase tracking-wider">
            Card Transactions
          </p>
          <p className="text-2xl font-bold text-apple-blue font-mono tabular-nums mt-1">
            ₹{Number(stats.cardTotal || 0).toLocaleString('en-IN', { minimumFractionDigits: 2 })}
          </p>
        </div>
        <div className="spatial-card p-4 rounded-2xl border-purple-500/20 bg-purple-500/5">
          <p className="text-[11px] font-bold text-purple-600 dark:text-purple-400 uppercase tracking-wider">
            UPI / QR Digital
          </p>
          <p className="text-2xl font-bold text-purple-600 dark:text-purple-400 font-mono tabular-nums mt-1">
            ₹{Number(stats.upiTotal || 0).toLocaleString('en-IN', { minimumFractionDigits: 2 })}
          </p>
        </div>
      </div>

      {/* Filter & Search Bar */}
      <div className="spatial-card relative z-20 p-3 rounded-2xl flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="relative flex-1 max-w-md">
          <Search className="w-3.5 h-3.5 text-[var(--spatial-text-muted)] absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            placeholder="Search receipt #, job ticket, customer, ref..."
            value={search}
            onChange={handleSearchChange}
            className="w-full pl-8 pr-8 py-2 text-xs spatial-input rounded-xl"
          />
          {search && (
            <button
              type="button"
              onClick={() => {
                setSearch('');
                setPage(1);
                setSelectedIds([]);
              }}
              className="absolute right-2.5 top-1/2 -translate-y-1/2 p-0.5 text-[var(--spatial-text-muted)] hover:text-[var(--spatial-text-title)] rounded-md transition-colors cursor-pointer"
              title="Clear search"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Spatial Date Filter */}
          <SpatialDateFilter
            preset={datePreset}
            startDate={startDate}
            endDate={endDate}
            onChange={handleDateFilterChange}
            align="right"
          />

          <div className="w-40 sm:w-44">
            <SpatialSelect
              value={methodFilter}
              onChange={(val) => handleFilterChange(val)}
              options={[
                { value: 'ALL', label: 'All Methods' },
                { value: 'CASH', label: 'Cash' },
                { value: 'CARD', label: 'Credit / Debit Card' },
                { value: 'UPI', label: 'UPI / QR Digital' },
                { value: 'BANK_TRANSFER', label: 'Bank Wire' },
                { value: 'OTHER', label: 'Other' },
              ]}
            />
          </div>
        </div>
      </div>

      {/* Main Table Card */}
      <Card
        title={`All Transactions (${total})`}
        subtitle="Manage receipts, audit transaction logs, and review customer settlements"
        bodyClassName="p-0"
      >
        {loading && payments.length === 0 ? (
          <TableSkeleton rows={7} columns={6} showHeader={false} showPagination={false} />
        ) : payments.length === 0 ? (
          <EmptyState
            icon={IndianRupee}
            title="No payments recorded"
            description="When customers pay deposits or settle repair balances, receipts will show here."
          />
        ) : (
          <div className="spatial-tab-pane">
            <div className="overflow-x-auto table-scrollbar w-full pb-2">
              <table className="w-full text-left text-xs min-w-[1100px]">
                <thead className="bg-[var(--spatial-card-subtle)] border-b border-[var(--spatial-border)] text-[var(--spatial-text-muted)] uppercase font-semibold text-[11px] whitespace-nowrap">
                  <tr>
                    <th className="px-4 py-3 w-10 text-center whitespace-nowrap">
                      <input
                        type="checkbox"
                        checked={isAllCurrentPageSelected}
                        onChange={handleSelectAll}
                        className="rounded border-[var(--spatial-border)] text-sky-600 focus:ring-sky-500 w-4 h-4 cursor-pointer"
                        title="Select all on this page"
                      />
                    </th>
                    <th className="px-4 py-3 whitespace-nowrap">Receipt / Ref</th>
                    <th className="px-4 py-3 whitespace-nowrap">Type</th>
                    <th className="px-4 py-3 whitespace-nowrap">Job Ticket</th>
                    <th className="px-4 py-3 whitespace-nowrap">Customer</th>
                    <th className="px-4 py-3 whitespace-nowrap">Device</th>
                    <th className="px-4 py-3 whitespace-nowrap">Method</th>
                    <th className="px-4 py-3 text-right whitespace-nowrap">Amount</th>
                    <th className="px-4 py-3 whitespace-nowrap">Date & Time</th>
                    <th className="px-4 py-3 text-center whitespace-nowrap">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--spatial-border)]">
                  {payments.map((p) => {
                    const isSelected = selectedIds.includes(p.id);
                    return (
                      <tr
                        key={p.id}
                        className={`transition-colors ${
                          isSelected
                            ? 'bg-sky-500/10'
                            : 'hover:bg-[var(--spatial-card-subtle)]'
                        }`}
                      >
                        <td className="px-4 py-3.5 text-center whitespace-nowrap">
                          <input
                            type="checkbox"
                            checked={isSelected}
                            disabled={p.source === 'SALE'}
                            onChange={() => handleToggleSelect(p.id)}
                            className="rounded border-[var(--spatial-border)] text-sky-600 focus:ring-sky-500 w-4 h-4 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                          />
                        </td>
                        <td className="px-4 py-3.5 font-mono font-bold text-[var(--spatial-text-title)] whitespace-nowrap">
                          {p.payment_number}
                        </td>
                        <td className="px-4 py-3.5 whitespace-nowrap">
                          <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${
                            p.source === 'SALE'
                              ? 'bg-violet-500/10 text-violet-500 border-violet-500/20'
                              : 'bg-sky-500/10 text-sky-500 border-sky-500/20'
                          }`}>
                            {p.source === 'SALE' ? 'Sale' : 'Repair'}
                          </span>
                        </td>
                        <td className="px-4 py-3.5 whitespace-nowrap">
                          {p.source === 'SALE' ? (
                            <button
                              type="button"
                              onClick={() => navigate('/sales')}
                              className="font-mono font-bold text-violet-400 hover:text-violet-300 hover:underline flex items-center gap-1 whitespace-nowrap"
                              title="View Sale Invoice"
                            >
                              <span>{p.job_number}</span>
                              <ExternalLink className="w-3 h-3" />
                            </button>
                          ) : (
                            <button
                              type="button"
                              onClick={() => navigate(`/jobs/${p.job_id}`)}
                              className="font-mono font-bold text-sky-400 hover:text-sky-300 hover:underline flex items-center gap-1 whitespace-nowrap"
                              title="View Job Ticket"
                            >
                              <span>{p.job_number}</span>
                              <ExternalLink className="w-3 h-3" />
                            </button>
                          )}
                        </td>
                        <td className="px-4 py-3.5 font-semibold text-[var(--spatial-text-title)] whitespace-nowrap">
                          {p.customer_name}
                        </td>
                        <td className="px-4 py-3.5 text-[var(--spatial-text-body)] whitespace-nowrap">
                          {p.device_model}
                        </td>
                        <td className="px-4 py-3.5 whitespace-nowrap">
                          <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-[var(--spatial-card-subtle)] border border-[var(--spatial-border)] text-[var(--spatial-text-body)]">
                            {p.payment_method}
                          </span>
                        </td>
                        <td className="px-4 py-3.5 text-right font-mono font-bold text-emerald-400 whitespace-nowrap">
                          ₹{Number(p.amount).toFixed(2)}
                        </td>
                        <td className="px-4 py-3.5 text-[var(--spatial-text-muted)] font-mono text-[11px] whitespace-nowrap">
                          {new Date(p.paid_at || p.created_at).toLocaleString()}
                        </td>
                        <td className="px-4 py-3.5 text-center">
                          <div className="flex items-center justify-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => navigate(p.source === 'SALE' ? '/sales' : `/jobs/${p.job_id}`)}
                              className="p-1 text-[var(--spatial-text-muted)] hover:text-sky-400 hover:bg-sky-500/10 rounded transition-colors"
                              title={p.source === 'SALE' ? 'View Sale Invoice' : 'View Ticket'}
                            >
                              <ExternalLink className="w-3.5 h-3.5" />
                            </button>
                            {p.source !== 'SALE' && (
                              <Button
                                variant="unstyled"
                                type="button"
                                onClick={() => handleDeletePayment(p)}
                                className="p-1 text-[var(--spatial-text-muted)] hover:text-rose-400 hover:bg-rose-500/10 rounded transition-colors"
                                title="Delete Payment Record"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </Button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* Spatial Pagination */}
            <SpatialPagination
              currentPage={page}
              totalPages={totalPages}
              totalItems={total}
              pageSize={pageSize}
              pageSizeOptions={[10, 15, 20, 50]}
              onPageChange={setPage}
              onPageSizeChange={(newSize) => {
                setPageSize(newSize);
                setPage(1);
              }}
            />
          </div>
        )}
      </Card>

      {/* Bulk Action Bar */}
      <BulkActionBar
        selectedCount={selectedIds.length}
        onClear={() => setSelectedIds([])}
        onDelete={handleBulkDelete}
        isDeleting={isBulkDeleting}
        itemLabel="payment"
      />
    </div>
  );
};
export default PaymentsList;
