import React, { useState, useEffect, useCallback } from 'react';
import { useSelector } from 'react-redux';
import {
  Star,
  Sparkles,
  RefreshCw,
  AlertTriangle,
  MapPin,
  Mail,
  Link2,
  Unlink,
  Save,
  ShieldAlert,
  Send,
  Search,
} from 'lucide-react';
import toast from 'react-hot-toast';
import Swal from 'sweetalert2';
import { googleBusinessService } from '../../services/googleBusinessService';
import { useDebounce } from '../../hooks/useDebounce';
import { Card, EmptyState, TableSkeleton } from '../common/Card';
import { Button, SubmitForm } from '../common/Button';
import { Modal } from '../common/Modal';
import { SpatialSelect } from '../common/SpatialSelect';
import { SpatialPagination } from '../common/SpatialPagination';
import { formatInvoiceDate } from '../../utils/billFormatters';

const STATUS_BADGE_STYLES = {
  PUBLISHED: 'bg-emerald-500/15 text-emerald-400 border-emerald-500/30',
  NEEDS_APPROVAL: 'bg-amber-500/15 text-amber-400 border-amber-500/30',
  FAILED: 'bg-rose-500/15 text-rose-400 border-rose-500/30',
  FAILED_PERMANENT: 'bg-rose-500/20 text-rose-300 border-rose-500/40',
  ALREADY_REPLIED: 'bg-indigo-500/15 text-indigo-300 border-indigo-500/30',
  SKIPPED_DISABLED: 'bg-slate-500/15 text-slate-300 border-slate-500/30',
  NEW: 'bg-sky-500/15 text-sky-400 border-sky-500/30',
  PUBLISHING: 'bg-sky-500/15 text-sky-300 border-sky-500/30',
  DELETED_ON_GOOGLE: 'bg-slate-600/15 text-slate-400 border-slate-500/25',
};

const STATUS_LABELS = {
  PUBLISHED: 'Published',
  NEEDS_APPROVAL: 'Needs Approval',
  FAILED: 'Retry Scheduled',
  FAILED_PERMANENT: 'Failed (Manual Retry)',
  ALREADY_REPLIED: 'Existing Reply',
  SKIPPED_DISABLED: 'Auto-Reply Paused',
  NEW: 'Queued',
  PUBLISHING: 'Publishing...',
  DELETED_ON_GOOGLE: 'Deleted on Google',
};

export const GoogleBusinessProfileTab = () => {
  const { user } = useSelector((state) => state.auth);
  const canManage = ['admin', 'developer'].includes(user?.role_id);

  const [_loadingStatus, setLoadingStatus] = useState(true);
  const [loadingReviews, setLoadingReviews] = useState(true);
  const [statusPayload, setStatusPayload] = useState(null);

  // Location selection state
  const [selectedLocationInput, setSelectedLocationInput] = useState('');
  const [isFetchingLocations, setIsFetchingLocations] = useState(false);
  const [isSelectingLocation, setIsSelectingLocation] = useState(false);

  // Auto-reply config form state
  const [configForm, setConfigForm] = useState({
    auto_reply_enabled: false,
    reply_language: 'AUTO',
    reply_tone: 'PROFESSIONAL',
    custom_instructions: '',
    require_negative_approval: true,
    negative_rating_threshold: 3,
  });
  const [isSavingConfig, setIsSavingConfig] = useState(false);
  const [isConnecting, setIsConnecting] = useState(false);
  const [isDisconnecting, setIsDisconnecting] = useState(false);
  const [isSyncing, setIsSyncing] = useState(false);

  // Reviews table state
  const [reviews, setReviews] = useState([]);
  const [reviewsTotal, setReviewsTotal] = useState(0);
  const [stats, setStats] = useState({
    total: 0,
    published: 0,
    needs_approval: 0,
    failed: 0,
    already_replied: 0,
    skipped_disabled: 0,
    pending: 0,
  });
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [ratingFilter, setRatingFilter] = useState('ALL');
  const [search, setSearch] = useState('');
  const debouncedSearch = useDebounce(search, 350);
  const [page, setPage] = useState(1);
  const [pageSize] = useState(12);

  // Approval / Reply Editor Modal
  const [activeReview, setActiveReview] = useState(null);
  const [replyDraftInput, setReplyDraftInput] = useState('');
  const [isGeneratingDraft, setIsGeneratingDraft] = useState(false);
  const [isPublishingApproval, setIsPublishingApproval] = useState(false);
  const [retryingId, setRetryingId] = useState(null);

  const fetchStatus = useCallback(async (silent = false) => {
    try {
      if (!silent) setLoadingStatus(true);
      const data = await googleBusinessService.getStatus();
      setStatusPayload(data);
      const conn = data?.connection || {};
      setSelectedLocationInput(conn.location_resource_name || conn.available_locations?.[0]?.location_resource_name || '');
      setConfigForm({
        auto_reply_enabled: Boolean(conn.auto_reply_enabled),
        reply_language: conn.reply_language || 'AUTO',
        reply_tone: conn.reply_tone || 'PROFESSIONAL',
        custom_instructions: conn.custom_instructions || '',
        require_negative_approval: conn.require_negative_approval !== false,
        negative_rating_threshold: Number(conn.negative_rating_threshold || 3),
      });
      if (data?.stats) {
        setStats(data.stats);
      }
    } catch (err) {
      if (!silent) toast.error(err.message || 'Failed to load Google Business status.');
    } finally {
      if (!silent) setLoadingStatus(false);
    }
  }, []);

  const fetchReviews = useCallback(async (silent = false) => {
    try {
      if (!silent) setLoadingReviews(true);
      const res = await googleBusinessService.getReviews({
        page,
        limit: pageSize,
        status: statusFilter,
        rating: ratingFilter,
        search: debouncedSearch,
      });
      setReviews(res?.reviews || []);
      setReviewsTotal(res?.total || 0);
      if (res?.stats) setStats(res.stats);
    } catch (err) {
      if (!silent) toast.error(err.message || 'Failed to load synced Google reviews.');
    } finally {
      if (!silent) setLoadingReviews(false);
    }
  }, [page, pageSize, statusFilter, ratingFilter, debouncedSearch]);

  useEffect(() => {
    fetchStatus();
  }, [fetchStatus]);

  useEffect(() => {
    fetchReviews();
  }, [fetchReviews]);

  const currentSyncStatus = statusPayload?.connection?.sync_status;
  const currentConnected =
    statusPayload?.connection?.connection_status === 'CONNECTED' &&
    Boolean(statusPayload?.connection?.location_resource_name);
  const currentAutoReplyEnabled = Boolean(statusPayload?.connection?.auto_reply_enabled);

  // Auto-poll every 3s while SYNCING so the badge & newly replied reviews update live,
  // and refresh every 30s while connected so background auto-replies appear automatically.
  useEffect(() => {
    if (!currentConnected) return;
    if (currentSyncStatus === 'SYNCING') {
      const fastTimer = setInterval(() => {
        fetchStatus(true);
        fetchReviews(true);
      }, 3000);
      return () => clearInterval(fastTimer);
    }
    if (currentAutoReplyEnabled) {
      const idleTimer = setInterval(() => {
        fetchStatus(true);
        fetchReviews(true);
      }, 30000);
      return () => clearInterval(idleTimer);
    }
  }, [currentConnected, currentSyncStatus, currentAutoReplyEnabled, fetchStatus, fetchReviews]);

  const handleConnectGoogle = async () => {
    try {
      setIsConnecting(true);
      const res = await googleBusinessService.getConnectUrl();
      if (!res?.authUrl) {
        throw new Error('Could not generate Google authorization URL.');
      }
      window.location.href = res.authUrl;
    } catch (err) {
      toast.error(err.message || 'Unable to initiate Google connection.');
      setIsConnecting(false);
    }
  };

  const handleDisconnectGoogle = async () => {
    const confirm = await Swal.fire({
      title: 'Disconnect Google Business Profile?',
      text: 'Automatic review synchronization and AI replies will stop immediately. Existing review logs will be preserved.',
      icon: 'warning',
      showCancelButton: true,
      confirmButtonColor: '#e11d48',
      cancelButtonColor: '#64748b',
      confirmButtonText: 'Yes, Disconnect',
    });
    if (!confirm.isConfirmed) return;

    try {
      setIsDisconnecting(true);
      await googleBusinessService.disconnect();
      toast.success('Google Business Profile disconnected.');
      await Promise.all([fetchStatus(true), fetchReviews(true)]);
    } catch (err) {
      toast.error(err.message || 'Failed to disconnect Google account.');
    } finally {
      setIsDisconnecting(false);
    }
  };

  const handleRefreshLocations = async () => {
    try {
      setIsFetchingLocations(true);
      const data = await googleBusinessService.getLocations();
      const locs = data?.locations || [];
      setStatusPayload((prev) => ({
        ...prev,
        connection: {
          ...(prev?.connection || {}),
          available_locations: locs,
        },
      }));
      if (locs.length > 0 && !selectedLocationInput) {
        setSelectedLocationInput(locs[0].location_resource_name);
      }
      toast.success(`Loaded ${locs.length} authorized business location(s).`);
    } catch (err) {
      toast.error(err.message || 'Failed to fetch locations from Google.');
    } finally {
      setIsFetchingLocations(false);
    }
  };

  const handleConfirmLocation = async () => {
    if (!selectedLocationInput) {
      toast.error('Please choose a business location first.');
      return;
    }
    try {
      setIsSelectingLocation(true);
      const res = await googleBusinessService.selectLocation(selectedLocationInput);
      toast.success(res.message || 'Business location saved!');
      await Promise.all([fetchStatus(true), fetchReviews(true)]);
    } catch (err) {
      toast.error(err.message || 'Could not select location.');
    } finally {
      setIsSelectingLocation(false);
    }
  };

  const handleSaveConfig = async (e) => {
    e?.preventDefault();
    try {
      setIsSavingConfig(true);
      const res = await googleBusinessService.updateSettings({
        auto_reply_enabled: Boolean(configForm.auto_reply_enabled),
        reply_language: configForm.reply_language,
        reply_tone: configForm.reply_tone,
        custom_instructions: configForm.custom_instructions,
        require_negative_approval: Boolean(configForm.require_negative_approval),
        negative_rating_threshold: Number(configForm.negative_rating_threshold || 3),
      });
      toast.success(res.message || 'Auto-reply settings saved!');
      await fetchStatus(true);
    } catch (err) {
      toast.error(err.message || 'Failed to save auto-reply settings.');
    } finally {
      setIsSavingConfig(false);
    }
  };

  const handleToggleAutoReplyImmediate = async (nextVal) => {
    const conn = statusPayload?.connection || {};
    if (nextVal && (conn.connection_status !== 'CONNECTED' || !conn.location_resource_name)) {
      if (conn.connection_status === 'CONNECTED_SELECT_LOCATION' && availableLocations.length > 0) {
        toast.error('Please click "Confirm Location" first to activate your Business Profile, then enable automatic replies.');
        const locBox = document.getElementById('gbp-location-selector');
        if (locBox) {
          locBox.scrollIntoView({ behavior: 'smooth', block: 'center' });
        }
      } else {
        toast.error('Connect your Google Account and confirm a business location before enabling automatic replies.');
      }
      return;
    }
    const prev = configForm.auto_reply_enabled;
    setConfigForm((f) => ({ ...f, auto_reply_enabled: nextVal }));
    try {
      await googleBusinessService.updateSettings({ auto_reply_enabled: nextVal });
      const intervalMin = statusPayload?.scheduler?.intervalMinutes || 10;
      toast.success(
        nextVal
          ? `Automatic AI review replies enabled! New reviews are checked every ${intervalMin} min.`
          : 'Automatic AI review replies paused.'
      );
      await fetchStatus(true);
    } catch (err) {
      setConfigForm((f) => ({ ...f, auto_reply_enabled: prev }));
      toast.error(err.message || 'Failed to update automatic replies toggle.');
    }
  };

  const handleManualSync = async () => {
    try {
      setIsSyncing(true);
      const res = await googleBusinessService.syncNow();
      toast.success(res.message || 'Reviews synchronized successfully!');
      await Promise.all([fetchStatus(true), fetchReviews(true)]);
    } catch (err) {
      toast.error(err.message || 'Review synchronization failed.');
      await fetchStatus(true);
    } finally {
      setIsSyncing(false);
    }
  };

  const handleRetryReview = async (reviewId) => {
    try {
      setRetryingId(reviewId);
      const res = await googleBusinessService.retryReview(reviewId);
      toast.success(res.message || 'Reply retry processed.');
      await Promise.all([fetchStatus(true), fetchReviews(true)]);
    } catch (err) {
      toast.error(err.message || 'Retry failed.');
    } finally {
      setRetryingId(null);
    }
  };

  const handleOpenReviewModal = (rev) => {
    setActiveReview(rev);
    setReplyDraftInput(rev.published_reply || rev.generated_reply || rev.existing_google_reply || '');
  };

  const handleRegenerateDraft = async () => {
    if (!activeReview) return;
    try {
      setIsGeneratingDraft(true);
      const res = await googleBusinessService.regenerateDraft(activeReview.id);
      const updated = res?.data?.review || res?.review;
      if (updated?.generated_reply) {
        setReplyDraftInput(updated.generated_reply);
        setActiveReview(updated);
        toast.success('Fresh Gemini reply draft ready!');
        await fetchReviews(true);
      }
    } catch (err) {
      toast.error(err.message || 'Failed to generate AI draft.');
    } finally {
      setIsGeneratingDraft(false);
    }
  };

  const handleApproveAndPublish = async (e) => {
    e?.preventDefault();
    if (!activeReview) return;
    if (!replyDraftInput.trim() || replyDraftInput.trim().length < 5) {
      toast.error('Please enter a valid reply before publishing.');
      return;
    }
    try {
      setIsPublishingApproval(true);
      const res = await googleBusinessService.approveAndPublish(activeReview.id, replyDraftInput.trim());
      toast.success(res.message || 'Reply published to Google Business Profile!');
      setActiveReview(null);
      await Promise.all([fetchStatus(true), fetchReviews(true)]);
    } catch (err) {
      toast.error(err.message || 'Failed to publish reply.');
    } finally {
      setIsPublishingApproval(false);
    }
  };

  const conn = statusPayload?.connection || {};
  const scheduler = statusPayload?.scheduler || {};
  const oauthConfigured = statusPayload?.oauth_configured !== false;
  const availableLocations = Array.isArray(conn.available_locations) ? conn.available_locations : [];
  const isConnected = conn.connection_status === 'CONNECTED' && Boolean(conn.location_resource_name);
  const needsLocationSelect = conn.connection_status === 'CONNECTED_SELECT_LOCATION';
  const needsReauth = conn.connection_status === 'REAUTH_REQUIRED';
  const hasAnyToken = Boolean(conn.has_oauth_tokens);
  const isSyncingStatus = conn.sync_status === 'SYNCING';

  return (
    <div className="space-y-6">
      {!oauthConfigured && (
        <div className="p-4 rounded-2xl bg-amber-500/10 border border-amber-500/30 flex items-start gap-3 text-xs">
          <AlertTriangle className="w-5 h-5 text-amber-400 shrink-0 mt-0.5" />
          <div>
            <p className="font-bold text-amber-300">Google Cloud OAuth Credentials Required on Server</p>
            <p className="text-[var(--spatial-text-muted)] mt-0.5 leading-relaxed">
              Set <code className="font-mono text-amber-200">GOOGLE_BUSINESS_CLIENT_ID</code> and{' '}
              <code className="font-mono text-amber-200">GOOGLE_BUSINESS_CLIENT_SECRET</code> in backend environment variables, and register redirect URI:{' '}
              <code className="font-mono text-sky-300 break-all">{statusPayload?.redirect_uri || '/api/google-business/oauth/callback'}</code>
            </p>
          </div>
        </div>
      )}

      {needsReauth && (
        <div className="p-4 rounded-2xl bg-rose-500/10 border border-rose-500/30 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
          <div className="flex items-start gap-3">
            <ShieldAlert className="w-5 h-5 text-rose-400 shrink-0 mt-0.5" />
            <div>
              <p className="font-bold text-rose-300">Google Authorization Expired or Revoked</p>
              <p className="text-[var(--spatial-text-muted)] mt-0.5">
                {conn.last_error || 'Automatic replies were paused safely. Reconnect your Google Account to resume.'}
              </p>
            </div>
          </div>
          {canManage && (
            <Button loadingText="Connecting…" size="sm" variant="primary" onClick={handleConnectGoogle} loading={isConnecting}>
              Reconnect Google Account
            </Button>
          )}
        </div>
      )}

      {/* KPI Summary Strip */}
      <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
        <div className="p-4 rounded-2xl bg-[var(--spatial-bg-card)] border border-[var(--spatial-border)]">
          <span className="text-[10px] font-bold uppercase tracking-wider text-[var(--spatial-text-muted)] block">
            Profile Status
          </span>
          <div className="mt-1.5 flex items-center gap-1.5">
            <span
              className={`w-2.5 h-2.5 rounded-full ${
                isConnected
                  ? 'bg-emerald-400'
                  : needsLocationSelect
                    ? 'bg-amber-400'
                    : needsReauth
                      ? 'bg-rose-400'
                      : 'bg-slate-500'
              }`}
            />
            <span className="text-sm font-bold text-[var(--spatial-text-title)]">
              {isConnected ? 'Connected' : needsLocationSelect ? 'Select Location' : needsReauth ? 'Reauth Needed' : 'Disconnected'}
            </span>
          </div>
          <p className="text-[10px] text-[var(--spatial-text-muted)] mt-1 truncate">
            {conn.auto_reply_enabled ? 'Auto-Reply Enabled' : 'Auto-Reply Disabled'}
          </p>
        </div>

        <div className="p-4 rounded-2xl bg-[var(--spatial-bg-card)] border border-[var(--spatial-border)]">
          <span className="text-[10px] font-bold uppercase tracking-wider text-sky-400 block">Synced Reviews</span>
          <div className="text-xl font-bold font-mono text-[var(--spatial-text-title)] mt-1">{stats.total}</div>
          <p className="text-[10px] text-[var(--spatial-text-muted)] mt-0.5">From Google Profile</p>
        </div>

        <div className="p-4 rounded-2xl bg-[var(--spatial-bg-card)] border border-[var(--spatial-border)]">
          <span className="text-[10px] font-bold uppercase tracking-wider text-emerald-400 block">Published</span>
          <div className="text-xl font-bold font-mono text-emerald-400 mt-1">{stats.published}</div>
          <p className="text-[10px] text-[var(--spatial-text-muted)] mt-0.5">AI Replies Live</p>
        </div>

        <div className="p-4 rounded-2xl bg-[var(--spatial-bg-card)] border border-[var(--spatial-border)]">
          <span className="text-[10px] font-bold uppercase tracking-wider text-amber-400 block">Needs Approval</span>
          <div className="text-xl font-bold font-mono text-amber-400 mt-1">{stats.needs_approval}</div>
          <p className="text-[10px] text-[var(--spatial-text-muted)] mt-0.5">Waiting Owner Review</p>
        </div>

        <div className="p-4 rounded-2xl bg-[var(--spatial-bg-card)] border border-[var(--spatial-border)] col-span-2 md:col-span-1">
          <span className="text-[10px] font-bold uppercase tracking-wider text-rose-400 block">Failed / Retry</span>
          <div className="text-xl font-bold font-mono text-rose-400 mt-1">{stats.failed}</div>
          <p className="text-[10px] text-[var(--spatial-text-muted)] mt-0.5">Requires Attention</p>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <Card
          className="min-w-0"
          title="Google Business Profile Connection"
          subtitle="Official OAuth 2.0 connection — never asks for Gmail password or OTP"
          action={
            canManage && (
              <div className="flex items-center gap-2 flex-wrap">
                {hasAnyToken && (
                  <Button
                    loadingText="Disconnecting…"
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={handleDisconnectGoogle}
                    loading={isDisconnecting}
                    className="text-rose-400 border-rose-500/30 hover:bg-rose-500/10 flex items-center gap-1.5"
                  >
                    <Unlink className="w-3.5 h-3.5" />
                    <span>Disconnect</span>
                  </Button>
                )}
                <Button
                  loadingText="Connecting…"
                  type="button"
                  variant="primary"
                  size="sm"
                  onClick={handleConnectGoogle}
                  loading={isConnecting}
                  disabled={!oauthConfigured}
                  className="flex items-center gap-1.5"
                >
                  <Link2 className="w-3.5 h-3.5" />
                  <span>{hasAnyToken ? 'Reconnect' : 'Connect Google Account'}</span>
                </Button>
              </div>
            )
          }
        >
          <div className="space-y-4 text-xs min-w-0">
            <div className="p-3.5 rounded-2xl bg-[var(--spatial-bg-card-subtle)] border border-[var(--spatial-border)] space-y-2 min-w-0">
              <div className="flex items-center justify-between gap-2 min-w-0">
                <span className="text-[var(--spatial-text-muted)] flex items-center gap-1.5 shrink-0">
                  <Mail className="w-3.5 h-3.5 text-sky-400" /> Google Account:
                </span>
                <span className="font-mono font-semibold text-[var(--spatial-text-title)] truncate min-w-0 text-right">
                  {conn.google_account_email || (hasAnyToken ? 'Authorized Account' : 'Not Connected')}
                </span>
              </div>
              <div className="flex items-start justify-between gap-2 min-w-0">
                <span className="text-[var(--spatial-text-muted)] flex items-center gap-1.5 shrink-0">
                  <MapPin className="w-3.5 h-3.5 text-emerald-400" /> Business Location:
                </span>
                <div className="text-right min-w-0">
                  <span className="font-bold text-[var(--spatial-text-title)] block break-words">
                    {conn.business_name || 'No location selected'}
                  </span>
                  {conn.location_address && (
                    <span className="text-[11px] text-[var(--spatial-text-muted)] block break-words">{conn.location_address}</span>
                  )}
                </div>
              </div>
            </div>

            {canManage && hasAnyToken && (
              <div
                id="gbp-location-selector"
                className={`p-3.5 rounded-2xl border space-y-2.5 min-w-0 transition-colors ${
                  needsLocationSelect && availableLocations.length > 0
                    ? 'bg-amber-500/8 border-amber-500/40'
                    : 'bg-[var(--spatial-bg-card-subtle)] border-[var(--spatial-border)]'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <label className="font-bold text-[var(--spatial-text-title)] uppercase text-[11px]">
                    Select Business Location ({availableLocations.length})
                  </label>
                  <button
                    aria-busy={isFetchingLocations}
                    type="button"
                    onClick={handleRefreshLocations}
                    disabled={isFetchingLocations}
                    className="text-[11px] font-semibold text-sky-400 hover:text-sky-300 flex items-center gap-1 cursor-pointer shrink-0"
                  >
                    <RefreshCw className={`w-3 h-3 ${isFetchingLocations ? 'animate-spin' : ''}`} />
                    <span>{isFetchingLocations ? 'Refreshing…' : 'Refresh'}</span>
                  </button>
                </div>

                {availableLocations.length === 0 ? (
                  <p className="text-[11px] text-amber-300/90">
                    No locations loaded yet. Ensure your Google Account manages a Business Profile and Business Profile API access is approved, then click Refresh.
                  </p>
                ) : (
                  <div className="space-y-2 min-w-0">
                    <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 min-w-0">
                      <div className="flex-1 min-w-0">
                        <SpatialSelect
                          value={selectedLocationInput}
                          onChange={setSelectedLocationInput}
                          options={availableLocations.map((loc) => ({
                            value: loc.location_resource_name,
                            label: `${loc.business_name}${loc.address ? ` — ${loc.address}` : ''}`,
                          }))}
                        />
                      </div>
                      <Button
                        loadingText="Confirming…"
                        type="button"
                        size="sm"
                        variant="primary"
                        onClick={handleConfirmLocation}
                        loading={isSelectingLocation}
                        className="shrink-0 whitespace-nowrap"
                      >
                        Confirm Location
                      </Button>
                    </div>
                    {needsLocationSelect && (
                      <p className="text-[11px] text-amber-400 font-medium">
                        Location detected! Click <span className="font-bold">Confirm Location</span> to activate your Business Profile.
                      </p>
                    )}
                  </div>
                )}
              </div>
            )}

            <div className="p-3.5 rounded-2xl bg-[var(--spatial-bg-card-subtle)] border border-[var(--spatial-border)] space-y-1.5 text-[11px]">
              <div className="flex items-center justify-between">
                <span className="text-[var(--spatial-text-muted)]">Reply Processing Status:</span>
                <span
                  className={`font-bold uppercase ${
                    isSyncingStatus
                      ? 'text-sky-400 animate-pulse'
                      : conn.sync_status === 'SUCCESS'
                        ? 'text-emerald-400'
                        : ['ERROR', 'PARTIAL_ERROR'].includes(conn.sync_status)
                          ? 'text-amber-400'
                          : 'text-[var(--spatial-text-title)]'
                  }`}
                >
                  {conn.sync_status || 'IDLE'}
                </span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-[var(--spatial-text-muted)]">Auto-Check Schedule:</span>
                <span
                  className={`font-semibold text-right ${
                    !scheduler?.enabled
                      ? 'text-slate-400'
                      : scheduler?.active && conn.auto_reply_enabled
                        ? 'text-emerald-400'
                        : 'text-amber-400'
                  }`}
                >
                  {!scheduler?.enabled
                    ? 'Background Sync Disabled'
                    : conn.auto_reply_enabled
                      ? `Automatic (Every ${scheduler?.intervalMinutes || 10} min)`
                      : `Every ${scheduler?.intervalMinutes || 10} min (Auto-Reply Off)`}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-[var(--spatial-text-muted)]">Last Synchronization:</span>
                <span className="font-mono text-[var(--spatial-text-body)]">
                  {conn.last_synced_at ? formatInvoiceDate(conn.last_synced_at) : 'Never synced'}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-[var(--spatial-text-muted)]">Last Successful Reply:</span>
                <span className="font-mono text-emerald-400">
                  {conn.last_successful_reply_at ? formatInvoiceDate(conn.last_successful_reply_at) : 'None yet'}
                </span>
              </div>
              {conn.last_error && (
                <div className="pt-1.5 mt-1 border-t border-[var(--spatial-border)] text-rose-400 flex items-start gap-1.5">
                  <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                  <span>{conn.last_error}</span>
                </div>
              )}
              {canManage && isConnected && (
                <div className="pt-2 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <span className="text-[10px] text-[var(--spatial-text-muted)]">
                    Runs automatically on the server (even when browser is closed). Clicking this checks immediately.
                  </span>
                  <Button
                    loadingText="Syncing…"
                    type="button"
                    size="sm"
                    variant="secondary"
                    onClick={handleManualSync}
                    loading={isSyncing}
                    disabled={isSyncing || isSyncingStatus}
                    className="flex items-center gap-1.5 shrink-0 self-end sm:self-auto"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${isSyncing || isSyncingStatus ? 'animate-spin' : ''}`} />
                    <span>{isSyncingStatus && !isSyncing ? 'Syncing in Background...' : 'Sync Reviews Now'}</span>
                  </Button>
                </div>
              )}
            </div>
          </div>
        </Card>

        <Card
          className="min-w-0"
          title="Gemini AI Automatic Reply Settings"
          subtitle="Remains disabled until explicitly enabled by the shop owner"
        >
          <SubmitForm onSubmit={handleSaveConfig} className="space-y-3.5 text-xs">
            <div className="flex items-center justify-between gap-3 p-3.5 rounded-2xl bg-[var(--spatial-bg-card-subtle)] border border-[var(--spatial-border)]">
              <div className="min-w-0">
                <p className="font-bold text-[var(--spatial-text-title)]">Enable Automatic AI Replies</p>
                <p className="text-[11px] text-[var(--spatial-text-muted)]">
                  Automatically generate and publish replies to eligible new Google reviews
                </p>
              </div>
              <label className="relative inline-flex items-center cursor-pointer shrink-0">
                <input
                  type="checkbox"
                  disabled={!canManage}
                  checked={configForm.auto_reply_enabled}
                  onChange={(e) => handleToggleAutoReplyImmediate(e.target.checked)}
                  className="sr-only peer"
                />
                <div className="w-11 h-6 bg-slate-700 rounded-full peer peer-checked:after:translate-x-full after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-emerald-500" />
              </label>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] font-bold text-[var(--spatial-text-title)] uppercase mb-1">
                  Reply Language
                </label>
                <SpatialSelect
                  value={configForm.reply_language}
                  onChange={(val) => setConfigForm({ ...configForm, reply_language: val })}
                  options={[
                    { value: 'AUTO', label: "Auto (Match Reviewer's Language)" },
                    { value: 'English', label: 'English' },
                    { value: 'Hindi', label: 'Hindi (हिन्दी)' },
                    { value: 'Gujarati', label: 'Gujarati (ગુજરાતી)' },
                  ]}
                />
              </div>

              <div>
                <label className="block text-[11px] font-bold text-[var(--spatial-text-title)] uppercase mb-1">
                  AI Reply Tone
                </label>
                <SpatialSelect
                  value={configForm.reply_tone}
                  onChange={(val) => setConfigForm({ ...configForm, reply_tone: val })}
                  options={[
                    { value: 'PROFESSIONAL', label: 'Professional (Balanced & Polite)' },
                    { value: 'FRIENDLY', label: 'Friendly (Warm & Conversational)' },
                    { value: 'FORMAL', label: 'Formal (Courteous & Executive)' },
                  ]}
                />
              </div>
            </div>

            <div className="flex items-center justify-between gap-3 p-3 rounded-2xl bg-[var(--spatial-bg-card-subtle)] border border-[var(--spatial-border)]">
              <div className="min-w-0">
                <p className="font-bold text-[var(--spatial-text-title)]">Hold Negative & Complaint Reviews for Approval</p>
                <p className="text-[11px] text-[var(--spatial-text-muted)]">
                  Hold 1–3 star reviews, refund disputes, and complaints for manual approval (recommended)
                </p>
              </div>
              <input
                type="checkbox"
                disabled={!canManage}
                checked={configForm.require_negative_approval}
                onChange={(e) => setConfigForm({ ...configForm, require_negative_approval: e.target.checked })}
                className="w-4 h-4 rounded text-sky-500 cursor-pointer shrink-0"
              />
            </div>

            <div>
              <label className="block text-[11px] font-bold text-[var(--spatial-text-title)] uppercase mb-1">
                Optional Business-Specific Instructions
              </label>
              <textarea
                rows={2}
                maxLength={500}
                disabled={!canManage}
                value={configForm.custom_instructions}
                onChange={(e) => setConfigForm({ ...configForm, custom_instructions: e.target.value })}
                placeholder="e.g. Mention our workshop and invite customers back for accessories or future device care."
                className="w-full px-3 py-2 spatial-input rounded-xl text-xs resize-none"
              />
              <div className="flex justify-end text-[10px] text-[var(--spatial-text-muted)] mt-0.5">
                {configForm.custom_instructions.length}/500
              </div>
            </div>

            {canManage && (
              <div className="flex justify-end pt-1">
                <Button loadingText="Saving…" type="submit" size="sm" variant="primary" loading={isSavingConfig} className="flex items-center gap-1.5">
                  <Save className="w-3.5 h-3.5" />
                  <span>Save Preferences</span>
                </Button>
              </div>
            )}
          </SubmitForm>
        </Card>
      </div>

      {/* Synced Reviews & Approval Queue */}
      <Card
        title="Synced Google Customer Reviews"
        subtitle="Monitor published AI replies, approve held negative reviews, and retry failed items"
      >
        <div className="space-y-4">
          <div className="flex flex-col md:flex-row items-stretch md:items-center justify-between gap-3">
            <div className="relative flex-1">
              <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-[var(--spatial-text-muted)]" />
              <input
                type="text"
                value={search}
                onChange={(e) => {
                  setSearch(e.target.value);
                  setPage(1);
                }}
                placeholder="Search reviewer name, review text, or AI reply..."
                className="w-full pl-9 pr-3 py-2 spatial-input rounded-xl text-xs"
              />
            </div>

            <div className="flex flex-col sm:flex-row sm:items-center gap-2 flex-wrap">
              <div className="w-full sm:w-44">
                <SpatialSelect
                  value={statusFilter}
                  onChange={(val) => {
                    setStatusFilter(val);
                    setPage(1);
                  }}
                  options={[
                    { value: 'ALL', label: 'All Reply Statuses' },
                    { value: 'NEEDS_APPROVAL', label: 'Needs Approval' },
                    { value: 'PUBLISHED', label: 'Published' },
                    { value: 'FAILED', label: 'Failed / Retrying' },
                    { value: 'ALREADY_REPLIED', label: 'Existing Reply' },
                    { value: 'SKIPPED_DISABLED', label: 'Auto-Reply Paused' },
                  ]}
                />
              </div>

              <div className="w-full sm:w-36">
                <SpatialSelect
                  value={ratingFilter}
                  onChange={(val) => {
                    setRatingFilter(val);
                    setPage(1);
                  }}
                  options={[
                    { value: 'ALL', label: 'All Ratings' },
                    { value: '5', label: '5 Stars' },
                    { value: '4', label: '4 Stars' },
                    { value: '3', label: '3 Stars' },
                    { value: '2', label: '2 Stars' },
                    { value: '1', label: '1 Star' },
                  ]}
                />
              </div>
            </div>
          </div>

          {loadingReviews ? (
            <TableSkeleton rows={5} cols={5} />
          ) : reviews.length === 0 ? (
            <EmptyState
              title="No Google Business reviews synced yet"
              description={
                isConnected
                  ? 'Click "Sync Reviews Now" above to pull customer reviews from your connected Google Business Profile.'
                  : 'Connect your Google Account and select your Business Profile location to start syncing customer reviews.'
              }
              icon={Star}
            />
          ) : (
            <div className="space-y-3">
              {reviews.map((rev) => {
                const badgeStyle = STATUS_BADGE_STYLES[rev.reply_status] || STATUS_BADGE_STYLES.NEW;
                const badgeLabel = STATUS_LABELS[rev.reply_status] || rev.reply_status;
                const displayReply = rev.published_reply || rev.existing_google_reply || rev.generated_reply;
                const canRetry = ['FAILED', 'FAILED_PERMANENT'].includes(rev.reply_status);
                const canApproveOrReply =
                  ['NEEDS_APPROVAL', 'SKIPPED_DISABLED', 'NEW', 'FAILED', 'FAILED_PERMANENT'].includes(rev.reply_status) &&
                  !rev.existing_google_reply;

                return (
                  <div
                    key={rev.id}
                    className="p-4 rounded-2xl bg-[var(--spatial-bg-card-subtle)] border border-[var(--spatial-border)] space-y-2.5 text-xs"
                  >
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-bold text-[var(--spatial-text-title)]">
                          {rev.reviewer_display_name || 'Google User'}
                        </span>
                        <div className="inline-flex items-center gap-0.5">
                          {[1, 2, 3, 4, 5].map((s) => (
                            <Star
                              key={s}
                              className={`w-3.5 h-3.5 ${s <= rev.star_rating ? 'fill-amber-400 text-amber-400' : 'text-slate-600'}`}
                            />
                          ))}
                        </div>
                        {rev.detected_language && (
                          <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-slate-500/15 text-[var(--spatial-text-muted)]">
                            {rev.detected_language}
                          </span>
                        )}
                        <span className="text-[11px] text-[var(--spatial-text-muted)] font-mono">
                          {formatInvoiceDate(rev.review_create_time || rev.created_at)}
                        </span>
                      </div>

                      <div className="flex items-center gap-2 flex-wrap">
                        <span className={`px-2.5 py-0.5 rounded-full text-[10px] font-bold border ${badgeStyle}`}>
                          {badgeLabel}
                        </span>
                        {canManage && canRetry && (
                          <Button loadingText="Retrying…" type="button" size="sm" variant="outline" loading={retryingId === rev.id} onClick={() => handleRetryReview(rev.id)} className="text-xs py-1 px-2.5">
                            Retry
                          </Button>
                        )}
                        {canManage && canApproveOrReply && (
                          <Button type="button" size="sm" variant="primary" onClick={() => handleOpenReviewModal(rev)} className="text-xs py-1 px-2.5">
                            {rev.reply_status === 'NEEDS_APPROVAL' ? 'Review & Approve' : 'Reply'}
                          </Button>
                        )}
                      </div>
                    </div>

                    <p className="text-[var(--spatial-text-body)] leading-relaxed">
                      {rev.comment ? `"${rev.comment}"` : <span className="italic text-[var(--spatial-text-muted)]">(Star rating only — no comment text)</span>}
                    </p>

                    {rev.approval_reason && rev.reply_status === 'NEEDS_APPROVAL' && (
                      <div className="text-[11px] text-amber-400 flex items-center gap-1.5">
                        <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                        <span>Held for manual approval: {rev.approval_reason}</span>
                      </div>
                    )}

                    {rev.last_error && canRetry && (
                      <div className="text-[11px] text-rose-400 flex items-center gap-1.5">
                        <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                        <span>
                          Error (Attempt {rev.retry_count || 1}): {rev.last_error}
                          {rev.next_retry_at ? ` • Next retry: ${formatInvoiceDate(rev.next_retry_at)}` : ''}
                        </span>
                      </div>
                    )}

                    {displayReply && (
                      <div className="p-3 rounded-xl bg-sky-500/8 border border-sky-500/20 space-y-1">
                        <div className="flex items-center justify-between text-[10px] font-bold uppercase text-sky-400">
                          <span className="flex items-center gap-1">
                            <Sparkles className="w-3 h-3" />
                            {rev.reply_status === 'PUBLISHED'
                              ? 'Published Reply'
                              : rev.reply_status === 'ALREADY_REPLIED'
                                ? 'Existing Owner Reply on Google'
                                : 'AI Draft Reply (Not Yet Published)'}
                          </span>
                          {rev.published_at && (
                            <span className="font-mono text-[10px] text-emerald-400">
                              Published {formatInvoiceDate(rev.published_at)}
                            </span>
                          )}
                        </div>
                        <p className="text-[var(--spatial-text-title)] leading-relaxed">{displayReply}</p>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          {reviewsTotal > pageSize && (
            <div className="pt-2 border-t border-[var(--spatial-border)]">
              <SpatialPagination currentPage={page} totalItems={reviewsTotal} pageSize={pageSize} onPageChange={setPage} />
            </div>
          )}
        </div>
      </Card>

      {/* Manual Approval & Reply Editor Modal */}
      {activeReview && (
        <Modal
          isOpen={Boolean(activeReview)}
          onClose={() => setActiveReview(null)}
          title={`Approve & Publish Google Reply — ${activeReview.reviewer_display_name || 'Customer'}`}
          maxWidth="max-w-xl"
        >
          <SubmitForm onSubmit={handleApproveAndPublish} className="space-y-4 text-xs">
            <div className="p-3.5 rounded-2xl bg-[var(--spatial-bg-card-subtle)] border border-[var(--spatial-border)] space-y-1.5">
              <div className="flex items-center justify-between">
                <span className="font-bold text-[var(--spatial-text-title)]">
                  {activeReview.reviewer_display_name || 'Google User'}
                </span>
                <div className="inline-flex items-center gap-0.5">
                  {[1, 2, 3, 4, 5].map((s) => (
                    <Star
                      key={s}
                      className={`w-3.5 h-3.5 ${
                        s <= activeReview.star_rating ? 'fill-amber-400 text-amber-400' : 'text-slate-600'
                      }`}
                    />
                  ))}
                </div>
              </div>
              <p className="text-[var(--spatial-text-body)] leading-relaxed">
                {activeReview.comment ? `"${activeReview.comment}"` : '(Star rating only)'}
              </p>
              {activeReview.approval_reason && (
                <p className="text-[11px] text-amber-400 pt-1">
                  Safety Note: {activeReview.approval_reason}
                </p>
              )}
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <label className="font-bold text-[var(--spatial-text-title)] uppercase text-[11px]">
                  Owner Reply to Publish on Google
                </label>
                <button
                  aria-busy={isGeneratingDraft}
                  type="button"
                  onClick={handleRegenerateDraft}
                  disabled={isGeneratingDraft}
                  className="text-[11px] font-semibold text-sky-400 hover:text-sky-300 flex items-center gap-1 cursor-pointer"
                >
                  <Sparkles className={`w-3.5 h-3.5 ${isGeneratingDraft ? 'animate-spin' : ''}`} />
                  <span>{isGeneratingDraft ? 'Generating...' : 'Generate Fresh AI Draft'}</span>
                </button>
              </div>
              <textarea
                rows={4}
                required
                maxLength={3500}
                value={replyDraftInput}
                onChange={(e) => setReplyDraftInput(e.target.value)}
                placeholder="Write or edit your official reply to this customer review..."
                className="w-full px-3 py-2.5 spatial-input rounded-xl text-xs leading-relaxed"
              />
              <p className="text-[10px] text-[var(--spatial-text-muted)]">
                Publishing posts this response publicly under your Google Business Profile. Existing Google replies are never overwritten.
              </p>
            </div>

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-[var(--spatial-border)]">
              <Button type="button" size="sm" variant="secondary" onClick={() => setActiveReview(null)}>
                Cancel
              </Button>
              <Button
                loadingText="Publishing…"
                type="submit"
                size="sm"
                variant="primary"
                loading={isPublishingApproval}
                className="flex items-center gap-1.5"
              >
                <Send className="w-3.5 h-3.5" />
                <span>Approve & Publish Reply</span>
              </Button>
            </div>
          </SubmitForm>
        </Modal>
      )}
    </div>
  );
};
