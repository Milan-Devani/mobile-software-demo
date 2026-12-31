import React, { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  FileText,
  Download,
  Printer,
  PlusCircle,
  RefreshCw,
  Search,
  ArrowUpRight,
  ArrowDownLeft,
  Building2,
  Phone,
} from 'lucide-react';
import VendorNavTabs from '../../components/vendors/VendorNavTabs';
import { Button } from '../../components/common/Button';
import { vendorService } from '../../services/vendorService';
import { SpatialSelect } from '../../components/common/SpatialSelect';
import { SpatialDateFilter } from '../../components/common/SpatialDateFilter';
import { VendorPaymentModal } from '../../components/vendors/VendorPaymentModal';
import { useDebounce } from '../../hooks/useDebounce';
import { SpatialPagination } from '../../components/common/SpatialPagination';

export default function VendorLedger() {
  const [searchParams, setSearchParams] = useSearchParams();
  const printRef = useRef(null);

  const [vendors, setVendors] = useState([]);
  const [selectedVendorId, setSelectedVendorId] = useState(searchParams.get('vendorId') || '');
  const [datePreset, setDatePreset] = useState(searchParams.get('datePreset') || 'ALL');
  const [startDate, setStartDate] = useState(searchParams.get('startDate') || '');
  const [endDate, setEndDate] = useState(searchParams.get('endDate') || '');
  const [searchTerm, setSearchTerm] = useState('');
  const debouncedSearchTerm = useDebounce(searchTerm, 300);

  const [statement, setStatement] = useState(null); // entries = current page only
  const [loading, setLoading] = useState(false);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [totalEntries, setTotalEntries] = useState(0);
  // When printing, the full (filtered) statement is loaded here so the printout is complete
  const [printEntries, setPrintEntries] = useState(null);
  const ledgerRequestIdRef = useRef(0);
  const [paymentModalOpen, setPaymentModalOpen] = useState(false);

  // Load vendors list
  const loadVendors = async () => {
    try {
      const res = await vendorService.getVendors({ limit: 1000 });
      const list = res?.data?.vendors || res?.vendors || [];
      setVendors(list);
      if (!selectedVendorId && list.length > 0) {
        setSelectedVendorId(list[0].id);
      }
    } catch (err) {
      console.error('Failed to load vendors', err);
    }
  };

  useEffect(() => {
    loadVendors();
  }, []);

  // Fetch ledger statement for selected vendor
  const fetchLedger = useCallback(async () => {
    if (!selectedVendorId) return;
    const requestId = ++ledgerRequestIdRef.current;
    try {
      setLoading(true);
      const params = { limit: pageSize, offset: (page - 1) * pageSize };
      if (startDate) params.startDate = startDate;
      if (endDate) params.endDate = endDate;
      if (debouncedSearchTerm.trim()) params.search = debouncedSearchTerm.trim();

      const res = await vendorService.getVendorLedger(selectedVendorId, params);
      if (requestId !== ledgerRequestIdRef.current) return;
      const data = res.data || res;
      const total = data?.total_entries ?? (data?.entries || []).length;
      if ((data?.entries || []).length === 0 && page > 1 && total > 0) {
        setPage(Math.max(1, Math.ceil(total / pageSize)));
        return;
      }
      setStatement(data);
      setTotalEntries(total);
    } catch (err) {
      console.error('Failed to fetch vendor ledger', err);
    } finally {
      if (requestId === ledgerRequestIdRef.current) setLoading(false);
    }
  }, [selectedVendorId, startDate, endDate, debouncedSearchTerm, page, pageSize]);

  // Vendor / date / search changed → back to page 1
  useEffect(() => {
    setPage(1);
  }, [selectedVendorId, startDate, endDate, debouncedSearchTerm]);

  /** Loads every matching entry (all pages) — used by CSV export and Print. */
  const fetchAllMatchingEntries = async () => {
    if (!selectedVendorId) return [];
    const params = {};
    if (startDate) params.startDate = startDate;
    if (endDate) params.endDate = endDate;
    if (debouncedSearchTerm.trim()) params.search = debouncedSearchTerm.trim();
    const res = await vendorService.getVendorLedger(selectedVendorId, params);
    return (res.data || res)?.entries || [];
  };

  useEffect(() => {
    fetchLedger();
  }, [fetchLedger]);

  // Sync URL query params
  useEffect(() => {
    const params = {};
    if (selectedVendorId) params.vendorId = selectedVendorId;
    if (datePreset && datePreset !== 'ALL') params.datePreset = datePreset;
    if (startDate) params.startDate = startDate;
    if (endDate) params.endDate = endDate;
    setSearchParams(params, { replace: true });
  }, [selectedVendorId, datePreset, startDate, endDate, setSearchParams]);

  // Filter entries based on search term
  // Search is applied on the server; entries are already the current page.
  // While printing, the full statement is shown instead.
  const filteredEntries = useMemo(() => {
    if (printEntries) return printEntries;
    return statement?.entries || [];
  }, [statement, printEntries]);

  // Active vendor profile
  const activeVendor = useMemo(() => {
    return vendors.find((v) => v.id === selectedVendorId) || statement?.vendor || null;
  }, [vendors, selectedVendorId, statement]);

  // Vendor options for SpatialSelect
  const vendorOptions = useMemo(() => {
    return vendors.map((v) => ({
      value: v.id,
      label: `${v.name} (${v.shop_name || 'Vendor'})`,
      badge: v.current_balance > 0 ? `Payable ₹${v.current_balance}` : v.current_balance < 0 ? `Receivable ₹${Math.abs(v.current_balance)}` : 'Nil Bal',
    }));
  }, [vendors]);

  // Date filter handler
  const handleDateFilterChange = ({ preset, startDate: start, endDate: end }) => {
    setDatePreset(preset);
    setStartDate(start);
    setEndDate(end);
  };

  // CSV Export
  const exportToCSV = async () => {
    if (!totalEntries) return;
    // Export the complete statement (all pages), not just the visible page
    let allEntries = [];
    try {
      allEntries = await fetchAllMatchingEntries();
    } catch (err) {
      console.error('Failed to export vendor ledger', err);
      return;
    }
    if (allEntries.length === 0) return;

    const headers = ['Date', 'Reference No', 'Description', 'Payment Mode', 'Debit (Rs)', 'Credit (Rs)', 'Running Balance (Rs)'];
    const rows = allEntries.map((e) => [
      `"${e.date || ''}"`,
      `"${e.reference_no || ''}"`,
      `"${(e.description || '').replace(/"/g, '""')}"`,
      `"${e.payment_mode || '-'}"`,
      e.debit || 0,
      e.credit || 0,
      e.running_balance || 0,
    ]);

    const csvContent = 'data:text/csv;charset=utf-8,' + [headers.join(','), ...rows.map((r) => r.join(','))].join('\n');
    const encodedUri = encodeURI(csvContent);
    const link = document.createElement('a');
    link.setAttribute('href', encodedUri);
    link.setAttribute('download', `Vendor_Ledger_${activeVendor?.name || 'Statement'}_${new Date().toISOString().split('T')[0]}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  // Print function
  const handlePrint = async () => {
    // Print the complete statement: load all matching entries, render, print, then restore the page view
    try {
      const allEntries = await fetchAllMatchingEntries();
      setPrintEntries(allEntries);
      setTimeout(() => {
        window.print();
        setPrintEntries(null);
      }, 80);
    } catch (err) {
      console.error('Failed to prepare ledger for printing', err);
      window.print();
    }
  };

  return (
    <div className="space-y-6 w-full pb-16">
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2.5">
            <div className="w-10 h-10 rounded-2xl bg-apple-blue/10 border border-apple-blue/20 text-apple-blue flex items-center justify-center">
              <FileText className="w-5 h-5" />
            </div>
            <div>
              <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-[var(--spatial-text-title)] flex items-center gap-2">
                Vendor Accounting Ledger
              </h1>
              <p className="text-xs text-[var(--spatial-text-muted)] mt-0.5">
                Full debit & credit transaction ledger, repair charges, payments, and running balances
              </p>
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <button
            aria-busy={loading}
            onClick={fetchLedger}
            disabled={loading}
            className="p-2.5 rounded-xl bg-[var(--spatial-bg-card)] hover:bg-[var(--spatial-bg-card-subtle)] text-[var(--spatial-text-body)] border border-[var(--spatial-border)] transition-all active:scale-95 flex items-center gap-2 text-sm cursor-pointer"
            title="Refresh Ledger"
          >
            <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin text-apple-blue' : ''}`} />
            <span className="sr-only sm:not-sr-only">{loading ? 'Refreshing…' : 'Refresh'}</span>
          </button>

          <Button
            variant="unstyled"
            loadingText="Exporting…"
            onClick={exportToCSV}
            disabled={!totalEntries}
            className="px-3.5 py-2.5 rounded-xl bg-[var(--spatial-bg-card)] hover:bg-[var(--spatial-bg-card-subtle)] text-[var(--spatial-text-body)] border border-[var(--spatial-border)] transition-all active:scale-95 flex items-center gap-2 text-sm font-medium disabled:opacity-50 cursor-pointer"
            title="Export to CSV"
          >
            <Download className="w-4 h-4" />
            <span className="hidden sm:inline">Export CSV</span>
          </Button>

          <Button
            variant="unstyled"
            loadingText="Preparing print…"
            onClick={handlePrint}
            disabled={!totalEntries}
            className="px-3.5 py-2.5 rounded-xl bg-[var(--spatial-bg-card)] hover:bg-[var(--spatial-bg-card-subtle)] text-[var(--spatial-text-body)] border border-[var(--spatial-border)] transition-all active:scale-95 flex items-center gap-2 text-sm font-medium disabled:opacity-50 cursor-pointer"
            title="Print Statement"
          >
            <Printer className="w-4 h-4" />
            <span className="hidden sm:inline">Print</span>
          </Button>

          <Button
            variant="primary"
            size="sm"
            icon={PlusCircle}
            onClick={() => setPaymentModalOpen(true)}
          >
            Record Payment / Voucher
          </Button>
        </div>
      </div>

      {/* Navigation Sub-Tabs */}
      <VendorNavTabs activeTab="/vendors/ledger" />

      {/* Filter and Vendor Select Bar */}
      <div className="spatial-card p-4 rounded-2xl space-y-4 relative z-20">
        <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-end">
          {/* Vendor Selector */}
          <div className="md:col-span-6">
            <label className="block text-xs font-bold text-[var(--spatial-text-title)] uppercase mb-1">
              Select Vendor Account
            </label>
            <SpatialSelect
              options={vendorOptions}
              value={selectedVendorId}
              onChange={setSelectedVendorId}
              searchable={true}
              placeholder="Search or Select Vendor..."
            />
          </div>

          {/* Date Filter */}
          <div className="md:col-span-6">
            <label className="block text-xs font-bold text-[var(--spatial-text-title)] uppercase mb-1">
              Ledger Date Range
            </label>
            <SpatialDateFilter
              preset={datePreset}
              startDate={startDate}
              endDate={endDate}
              onChange={handleDateFilterChange}
            />
          </div>
        </div>

        {/* Search within ledger */}
        <div className="relative">
          <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-[var(--spatial-text-muted)]" />
          <input
            type="text"
            placeholder="Search by description, reference number, transaction type, or payment mode..."
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            className="w-full pl-9 pr-3 py-2 rounded-xl spatial-input text-xs sm:text-sm"
          />
        </div>
      </div>

      {/* Selected Vendor Profile Header Card */}
      {activeVendor && (
        <div className="spatial-card p-4 rounded-2xl flex flex-col md:flex-row md:items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="w-12 h-12 rounded-2xl bg-apple-blue/10 border border-apple-blue/20 flex items-center justify-center text-apple-blue font-bold text-lg">
              {activeVendor.name ? activeVendor.name.charAt(0).toUpperCase() : 'V'}
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h2 className="text-lg font-bold text-[var(--spatial-text-title)]">{activeVendor.name}</h2>
                <span className="text-xs font-mono font-semibold px-2 py-0.5 rounded-md bg-apple-blue/10 text-apple-blue border border-apple-blue/20">
                  {activeVendor.code || 'VENDOR'}
                </span>
              </div>
              <div className="text-xs text-[var(--spatial-text-muted)] mt-0.5 flex items-center gap-3 flex-wrap">
                {activeVendor.shop_name && <span>{activeVendor.shop_name}</span>}
                {activeVendor.mobile && (
                  <span className="flex items-center gap-1 font-mono">
                    <Phone className="w-3 h-3 text-[var(--spatial-text-muted)]" />
                    {activeVendor.mobile}
                  </span>
                )}
                {activeVendor.gst_number && (
                  <span className="font-mono text-[11px]">GST: {activeVendor.gst_number}</span>
                )}
              </div>
            </div>
          </div>

          {/* Current Live Balance Banner */}
          <div className="flex items-center gap-4">
            <div className="text-left md:text-right">
              <span className="text-[11px] text-[var(--spatial-text-muted)] uppercase tracking-wider block font-semibold">
                Current Net Position
              </span>
              <div className="text-2xl font-bold font-mono tabular-nums mt-0.5">
                {activeVendor.current_balance > 0 ? (
                  <span className="text-amber-500 flex items-center gap-1.5">
                    ₹{parseFloat(activeVendor.current_balance).toLocaleString('en-IN')}{' '}
                    <span className="text-xs px-2 py-0.5 rounded-md bg-amber-500/10 text-amber-500 border border-amber-500/20 font-semibold">
                      Payable (We Owe)
                    </span>
                  </span>
                ) : activeVendor.current_balance < 0 ? (
                  <span className="text-emerald-500 flex items-center gap-1.5">
                    ₹{Math.abs(parseFloat(activeVendor.current_balance)).toLocaleString('en-IN')}{' '}
                    <span className="text-xs px-2 py-0.5 rounded-md bg-emerald-500/10 text-emerald-500 border border-emerald-500/20 font-semibold">
                      Receivable (Vendor Owes Us)
                    </span>
                  </span>
                ) : (
                  <span className="text-[var(--spatial-text-muted)] text-lg">₹0.00 (Balanced / Settled)</span>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Summary KPI Cards */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3.5">
        <div className="spatial-card p-4 rounded-2xl flex flex-col justify-between">
          <span className="text-[11px] text-[var(--spatial-text-muted)] font-semibold uppercase tracking-wider block">Opening Balance</span>
          <div className="text-2xl font-bold font-mono tabular-nums text-[var(--spatial-text-title)] mt-1.5">
            ₹{parseFloat(statement?.opening_balance || 0).toLocaleString('en-IN')}
          </div>
          <span className="text-[11px] text-[var(--spatial-text-muted)] mt-1 block">Account start position</span>
        </div>

        <div className="spatial-card p-4 rounded-2xl flex flex-col justify-between">
          <div className="flex items-center justify-between">
            <span className="text-[11px] text-apple-blue font-semibold uppercase tracking-wider">Total Debits</span>
            <ArrowUpRight className="w-4 h-4 text-apple-blue" />
          </div>
          <div className="text-2xl font-bold font-mono tabular-nums text-apple-blue mt-1.5">
            ₹{parseFloat(statement?.total_debit || 0).toLocaleString('en-IN')}
          </div>
          <span className="text-[11px] text-[var(--spatial-text-muted)] mt-1 block">Payments made / billed services</span>
        </div>

        <div className="spatial-card p-4 rounded-2xl flex flex-col justify-between">
          <div className="flex items-center justify-between">
            <span className="text-[11px] text-emerald-500 font-semibold uppercase tracking-wider">Total Credits</span>
            <ArrowDownLeft className="w-4 h-4 text-emerald-500" />
          </div>
          <div className="text-2xl font-bold font-mono tabular-nums text-emerald-500 mt-1.5">
            ₹{parseFloat(statement?.total_credit || 0).toLocaleString('en-IN')}
          </div>
          <span className="text-[11px] text-[var(--spatial-text-muted)] mt-1 block">Repair charges / funds received</span>
        </div>

        <div className="spatial-card p-4 rounded-2xl flex flex-col justify-between">
          <span className="text-[11px] text-[var(--spatial-text-muted)] font-semibold uppercase tracking-wider block">Closing Period Balance</span>
          <div className="text-2xl font-bold font-mono tabular-nums text-[var(--spatial-text-title)] mt-1.5">
            ₹{parseFloat(statement?.closing_balance || 0).toLocaleString('en-IN')}
          </div>
          <span className="text-[11px] text-[var(--spatial-text-muted)] mt-1 block">Calculated running total</span>
        </div>
      </div>

      {/* Ledger Entries Table */}
      <div className="spatial-card p-0 rounded-2xl overflow-hidden">
        {loading ? (
          <div className="p-12 text-center text-[var(--spatial-text-muted)] flex flex-col items-center justify-center gap-3">
            <RefreshCw className="w-6 h-6 animate-spin text-apple-blue" />
            <span>Computing vendor accounting ledger statement...</span>
          </div>
        ) : !selectedVendorId ? (
          <div className="p-12 text-center text-[var(--spatial-text-muted)]">
            <Building2 className="w-12 h-12 mx-auto mb-3 text-[var(--spatial-text-muted)]" />
            <p>Please select a vendor account above to view their financial ledger.</p>
          </div>
        ) : filteredEntries.length === 0 ? (
          <div className="p-12 text-center text-[var(--spatial-text-muted)]">
            <FileText className="w-12 h-12 mx-auto mb-3 text-[var(--spatial-text-muted)]" />
            <h3 className="text-base font-semibold text-[var(--spatial-text-title)]">No Ledger Entries Found</h3>
            <p className="text-xs text-[var(--spatial-text-muted)] mt-1 max-w-sm mx-auto">
              There are no debit or credit transactions recorded for this vendor within the selected period.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto table-scrollbar w-full pb-2 spatial-tab-pane">
            <table className="w-full text-left text-xs min-w-[950px]">
              <thead className="bg-[var(--spatial-bg-card-subtle)] border-b border-[var(--spatial-border)] text-[var(--spatial-text-muted)] uppercase font-semibold text-[11px] whitespace-nowrap">
                <tr>
                  <th className="py-3 px-4">Date</th>
                  <th className="py-3 px-4">Type / Ref No</th>
                  <th className="py-3 px-4">Description / Particulars</th>
                  <th className="py-3 px-4">Payment Mode</th>
                  <th className="py-3 px-4 text-right">Debit (₹)</th>
                  <th className="py-3 px-4 text-right">Credit (₹)</th>
                  <th className="py-3 px-4 text-right">Running Balance</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--spatial-border)]">
                {filteredEntries.map((entry, idx) => {
                  const isDebit = parseFloat(entry.debit) > 0;
                  const isCredit = parseFloat(entry.credit) > 0;
                  const runningBal = parseFloat(entry.running_balance || 0);

                  return (
                    <tr key={entry.id || idx} className="hover:bg-[var(--spatial-bg-card-subtle)] transition-colors">
                      {/* Date */}
                      <td className="py-3 px-4 text-xs font-mono text-[var(--spatial-text-muted)] whitespace-nowrap">
                        {entry.date}
                      </td>

                      {/* Type / Ref */}
                      <td className="py-3 px-4 whitespace-nowrap">
                        <div className="font-mono text-xs font-semibold text-apple-blue">
                          {entry.reference_no || '-'}
                        </div>
                        <span className="text-[10px] uppercase font-bold text-[var(--spatial-text-muted)]">
                          {entry.entry_type?.replace(/_/g, ' ') || 'TRANSACTION'}
                        </span>
                      </td>

                      {/* Description */}
                      <td className="py-3 px-4 max-w-md">
                        <div className="text-[var(--spatial-text-title)] text-xs font-medium">{entry.description}</div>
                        {entry.notes && (
                          <div className="text-[11px] text-[var(--spatial-text-muted)] mt-0.5 italic">
                            Notes: {entry.notes}
                          </div>
                        )}
                      </td>

                      {/* Payment Mode */}
                      <td className="py-3 px-4 text-xs whitespace-nowrap">
                        {entry.payment_mode && entry.payment_mode !== 'NONE' ? (
                          <span className="px-2 py-0.5 rounded-md text-[11px] font-semibold bg-[var(--spatial-bg-card-subtle)] text-[var(--spatial-text-title)] border border-[var(--spatial-border)]">
                            {entry.payment_mode}
                          </span>
                        ) : (
                          <span className="text-[var(--spatial-text-muted)]">-</span>
                        )}
                      </td>

                      {/* Debit */}
                      <td className="py-3 px-4 text-right font-mono font-semibold tabular-nums text-apple-blue whitespace-nowrap">
                        {isDebit ? `₹${parseFloat(entry.debit).toLocaleString('en-IN')}` : '-'}
                      </td>

                      {/* Credit */}
                      <td className="py-3 px-4 text-right font-mono font-semibold tabular-nums text-emerald-500 whitespace-nowrap">
                        {isCredit ? `₹${parseFloat(entry.credit).toLocaleString('en-IN')}` : '-'}
                      </td>

                      {/* Running Balance */}
                      <td className="py-3 px-4 text-right font-mono font-bold tabular-nums whitespace-nowrap">
                        {runningBal > 0 ? (
                          <span className="text-amber-500">
                            ₹{runningBal.toLocaleString('en-IN')} <span className="text-[10px] font-normal">Cr (Payable)</span>
                          </span>
                        ) : runningBal < 0 ? (
                          <span className="text-emerald-500">
                            ₹{Math.abs(runningBal).toLocaleString('en-IN')} <span className="text-[10px] font-normal">Dr (Receivable)</span>
                          </span>
                        ) : (
                          <span className="text-[var(--spatial-text-muted)] font-normal">₹0.00</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        {totalEntries > 0 && !printEntries && (
          <div className="p-4 border-t border-[var(--spatial-border)] print:hidden">
            <SpatialPagination
              currentPage={page}
              pageSize={pageSize}
              totalItems={totalEntries}
              pageSizeOptions={[20, 50, 100]}
              onPageChange={setPage}
              onPageSizeChange={(size) => {
                setPageSize(size);
                setPage(1);
              }}
            />
          </div>
        )}
      </div>

      {/* Record Payment Voucher Modal */}
      <VendorPaymentModal
        isOpen={paymentModalOpen}
        onClose={() => setPaymentModalOpen(false)}
        vendors={vendors}
        selectedVendorId={selectedVendorId}
        onPaymentRecorded={() => {
          loadVendors();
          fetchLedger();
        }}
      />
    </div>
  );
}

export { VendorLedger };
