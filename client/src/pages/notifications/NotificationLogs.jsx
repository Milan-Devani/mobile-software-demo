import React, { useState, useEffect, useCallback } from 'react';
import {
  Bell,
  Mail,
  MessageCircle,
  Smartphone,
  RotateCcw,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import toast from 'react-hot-toast';
import Swal from 'sweetalert2';
import { useDebounce } from '../../hooks/useDebounce';
import { notificationService } from '../../services/notificationService';
import { Card, EmptyState, TableSkeleton } from '../../components/common/Card';
import { Button } from '../../components/common/Button';
import { SpatialPagination } from '../../components/common/SpatialPagination';
import { SpatialSelect } from '../../components/common/SpatialSelect';
import { SpatialDateFilter } from '../../components/common/SpatialDateFilter';
import { BulkActionBar } from '../../components/common/BulkActionBar';
import { useLatestRequest } from '../../hooks/useLatestRequest';

export const NotificationLogs = () => {
  const [logs, setLogs] = useState([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [channelFilter, setChannelFilter] = useState('ALL');
  const [datePreset, setDatePreset] = useState('ALL');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [search, setSearch] = useState('');
  const debouncedSearch = useDebounce(search, 500);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  const [selectedIds, setSelectedIds] = useState([]);
  const [isBulkDeleting, setIsBulkDeleting] = useState(false);

  const beginLogsRequest = useLatestRequest();
  const fetchLogs = useCallback(async () => {
    const isLatest = beginLogsRequest();
    try {
      setLoading(true);
      const res = await notificationService.getLogs({
        channel: channelFilter,
        search: debouncedSearch,
        startDate,
        endDate,
        limit: pageSize,
        offset: (page - 1) * pageSize,
      });
      if (!isLatest()) return;

      const logsList = Array.isArray(res) ? res : (res?.logs || []);
      const totalCount = res?.total ?? (logsList ? logsList.length : 0);

      setLogs(logsList);
      setTotal(totalCount);
    } catch (err) {
      if (!isLatest()) return;
      toast.error('Failed to load notification logs');
    } finally {
      if (isLatest()) setLoading(false);
    }
  }, [channelFilter, debouncedSearch, startDate, endDate, page, pageSize, beginLogsRequest]);

  useEffect(() => {
    fetchLogs();
  }, [fetchLogs]);

  const handleFilterChange = (newChannel) => {
    setChannelFilter(newChannel);
    setPage(1);
    setSelectedIds([]);
  };

  const handleDateFilterChange = ({ preset, startDate: start, endDate: end }) => {
    setDatePreset(preset);
    setStartDate(start);
    setEndDate(end);
    setPage(1);
    setSelectedIds([]);
  };

  const handleSearchChange = (e) => {
    setSearch(e.target.value);
    setPage(1);
    setSelectedIds([]);
  };

  const handleResend = async (log) => {
    try {
      await notificationService.resend({
        jobId: log.job_id,
        customerId: log.customer_id,
        channel: log.channel,
        type: log.message_type,
      });
      toast.success(`Notification re-queued for ${log.recipient}!`);
      await fetchLogs();
    } catch (err) {
      toast.error(err.message || 'Failed to resend notification');
    }
  };

  // Selection handlers
  const handleSelectAll = (e) => {
    if (e.target.checked) {
      const pageIds = logs.map((l) => l.id);
      setSelectedIds(Array.from(new Set([...selectedIds, ...pageIds])));
    } else {
      const pageIdSet = new Set(logs.map((l) => l.id));
      setSelectedIds(selectedIds.filter((id) => !pageIdSet.has(id)));
    }
  };

  const handleToggleSelect = (id) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  const isAllCurrentPageSelected =
    logs.length > 0 && logs.every((l) => selectedIds.includes(l.id));

  // Single delete
  const handleDeleteLog = async (log) => {
    const result = await Swal.fire({
      title: 'Delete Notification Log?',
      text: `Remove audit entry for ${log.channel} dispatch to "${log.recipient}"?`,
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
        await notificationService.deleteNotification(log.id);
        toast.success('Notification log removed');
        setSelectedIds((prev) => prev.filter((id) => id !== log.id));
        await fetchLogs();
      } catch (err) {
        toast.error(err.message || 'Failed to delete notification log');
      }
    }
  };

  // Bulk delete
  const handleBulkDelete = async () => {
    if (selectedIds.length === 0) return;

    const result = await Swal.fire({
      title: `Delete ${selectedIds.length} Notification Logs?`,
      text: 'This will permanently remove the selected dispatch audit entries from your database.',
      icon: 'warning',
      showCancelButton: true,
      confirmButtonColor: '#e11d48',
      cancelButtonColor: '#64748b',
      confirmButtonText: `Delete ${selectedIds.length} Logs`,
      cancelButtonText: 'Cancel',
      background: 'var(--spatial-card-bg, #0f172a)',
      color: 'var(--spatial-text-title, #f8fafc)',
    });

    if (result.isConfirmed) {
      try {
        setIsBulkDeleting(true);
        const res = await notificationService.bulkDeleteNotifications(selectedIds);
        toast.success(res.message || `Deleted ${selectedIds.length} logs`);
        setSelectedIds([]);
        await fetchLogs();
      } catch (err) {
        toast.error(err.message || 'Failed to delete selected logs');
      } finally {
        setIsBulkDeleting(false);
      }
    }
  };

  const getChannelIcon = (ch) => {
    switch (ch) {
      case 'EMAIL':
        return <Mail className="w-3.5 h-3.5 text-sky-400" />;
      case 'WHATSAPP':
        return <MessageCircle className="w-3.5 h-3.5 text-emerald-400" />;
      case 'SMS':
        return <Smartphone className="w-3.5 h-3.5 text-indigo-400" />;
      default:
        return <Bell className="w-3.5 h-3.5 text-slate-400" />;
    }
  };

  const totalPages = Math.ceil(total / pageSize) || 1;

  return (
    <div className="space-y-6 w-full pb-16">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-2xl sm:text-3xl font-bold text-[var(--spatial-text-title)] tracking-tight">
            Notification Logs & Dispatch
          </h2>
          <p className="text-xs text-[var(--spatial-text-muted)] mt-1">
            Audit trail of customer automated messages sent via Email and WhatsApp
          </p>
        </div>
        <Button loadingText="Refreshing…" variant="outline" icon={RotateCcw} size="sm" onClick={fetchLogs} loading={loading}>
          Refresh Logs
        </Button>
      </div>

      {/* Filter & Search Bar */}
      <div className="spatial-card p-3 rounded-2xl flex flex-col sm:flex-row sm:items-center justify-between gap-3 relative z-20">
        <div className="relative flex-1 max-w-md">
          <Search className="w-3.5 h-3.5 text-[var(--spatial-text-muted)] absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            placeholder="Search recipient or message type..."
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
          <SpatialDateFilter
            preset={datePreset}
            startDate={startDate}
            endDate={endDate}
            onChange={handleDateFilterChange}
          />
          <div className="w-40 sm:w-44">
            <SpatialSelect
              value={channelFilter}
              onChange={(val) => handleFilterChange(val)}
              options={[
                { value: 'ALL', label: 'All Channels' },
                { value: 'WHATSAPP', label: 'WhatsApp' },
                { value: 'EMAIL', label: 'Email' },
                { value: 'SMS', label: 'SMS (Historical)' },
              ]}
            />
          </div>
        </div>
      </div>

      {/* Main Table Card */}
      <Card
        title={`Dispatch History (${total})`}
        subtitle="Real-time log of customer notifications and transmission receipts"
        bodyClassName="p-0"
      >
        {loading && logs.length === 0 ? (
          <TableSkeleton rows={7} columns={6} showHeader={false} showPagination={false} />
        ) : logs.length === 0 ? (
          <EmptyState
            icon={Bell}
            title="No notification logs found"
            description="When jobs are created, estimates sent, or devices marked ready for pickup, automated notifications will log here."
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
                    <th className="px-5 py-3 whitespace-nowrap">Channel</th>
                    <th className="px-5 py-3 whitespace-nowrap">Event / Message Type</th>
                    <th className="px-5 py-3 whitespace-nowrap">Recipient</th>
                    <th className="px-5 py-3 whitespace-nowrap">Job Number</th>
                    <th className="px-5 py-3 text-center whitespace-nowrap">Status</th>
                    <th className="px-5 py-3 whitespace-nowrap">Sent At</th>
                    <th className="px-5 py-3 text-center whitespace-nowrap">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--spatial-border)]">
                  {logs.map((log) => {
                    const isSelected = selectedIds.includes(log.id);
                    return (
                      <tr
                        key={log.id}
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
                            onChange={() => handleToggleSelect(log.id)}
                            className="rounded border-[var(--spatial-border)] text-sky-600 focus:ring-sky-500 w-4 h-4 cursor-pointer"
                          />
                        </td>
                        <td className="px-5 py-3.5 whitespace-nowrap">
                          <div className="flex items-center gap-1.5 font-bold text-[var(--spatial-text-title)] whitespace-nowrap">
                            {getChannelIcon(log.channel)}
                            <span>{log.channel}</span>
                          </div>
                        </td>
                        <td className="px-5 py-3.5 font-mono text-[var(--spatial-text-title)] font-medium whitespace-nowrap">
                          {log.message_type}
                        </td>
                        <td className="px-5 py-3.5 font-mono text-[var(--spatial-text-body)] whitespace-nowrap">
                          {log.recipient}
                        </td>
                        <td className="px-5 py-3.5 font-mono text-[var(--spatial-text-body)] font-semibold whitespace-nowrap">
                          {log.job_number || '—'}
                        </td>
                        <td className="px-5 py-3.5 text-center whitespace-nowrap">
                          <span
                            className={`px-2 py-0.5 rounded-full text-[10px] font-bold whitespace-nowrap ${
                              log.status === 'SENT'
                                ? 'bg-emerald-500/10 text-emerald-400 border border-emerald-400/20'
                                : 'bg-rose-500/10 text-rose-400 border border-rose-400/20'
                            }`}
                          >
                            {log.status}
                          </span>
                        </td>
                        <td className="px-5 py-3.5 text-[var(--spatial-text-muted)] font-mono text-[11px] whitespace-nowrap">
                          {new Date(log.created_at).toLocaleString()}
                        </td>
                        <td className="px-4 py-3.5 text-center">
                          <div className="flex items-center justify-center gap-1.5">
                            {log.job_id && (
                              <Button
                                variant="unstyled"
                                loadingText="Sending…"
                                type="button"
                                onClick={() => handleResend(log)}
                                className="px-2 py-1 bg-[var(--spatial-card-subtle)] hover:bg-sky-500/20 text-sky-400 font-medium rounded text-[11px] transition-colors border border-[var(--spatial-border)]"
                                title="Resend message"
                              >
                                Resend
                              </Button>
                            )}
                            <Button
                              variant="unstyled"
                              type="button"
                              onClick={() => handleDeleteLog(log)}
                              className="p-1 text-[var(--spatial-text-muted)] hover:text-rose-400 hover:bg-rose-500/10 rounded transition-colors"
                              title="Delete Log"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </Button>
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
        itemLabel="notification log"
      />
    </div>
  );
};
export default NotificationLogs;
