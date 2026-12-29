import React, { useState, useEffect, useRef, useCallback } from 'react';
import { useSelector, useDispatch } from 'react-redux';
import { useSearchParams } from 'react-router-dom';
import {
  Palette,
  Store,
  Bell,
  Users,
  Save,
  Plus,
  QrCode,
  Smartphone,
  Sparkles,
  Sun,
  Moon,
  Laptop,
  Check,
  RefreshCw,
  Search,
  Mail,
  Phone,
  Sliders,
  Trash2,
  X,
  LogOut,
  Database,
  Upload,
  Image as ImageIcon,
  Send,
  Eye,
  EyeOff,
  Star,
} from 'lucide-react';
import QRCode from 'qrcode';
import toast from 'react-hot-toast';
import Swal from 'sweetalert2';
import { useDebounce } from '../../hooks/useDebounce';
import { settingsService } from '../../services/settingsService';
import { setShopProfile } from '../../store/settingsSlice';
import { DEMO_SHOP, getInstagramQrSource } from '../../utils/shopProfile';
import { authService } from '../../services/authService';
import { API_BASE_URL } from '../../services/api';
import { Card, EmptyState, DetailSkeleton } from '../../components/common/Card';
import { Button } from '../../components/common/Button';
import { Modal } from '../../components/common/Modal';
import { Badge } from '../../components/common/Badge';
import { WhatsAppQrModal } from '../../components/common/WhatsAppQrModal';
import { SpatialPagination } from '../../components/common/SpatialPagination';
import { SpatialSelect } from '../../components/common/SpatialSelect';
import { BulkActionBar } from '../../components/common/BulkActionBar';
import {
  useTheme,
  SPATIAL_STYLES,
  THEME_MODES,
  ANIMATION_PREFERENCES,
} from '../../context/ThemeContext';

const GoogleBusinessProfileTab = React.lazy(() => import('../../components/settings/GoogleBusinessProfileTab').then(module => ({ default: module.GoogleBusinessProfileTab })));

const BackupManagementTab = React.lazy(() => import('../../components/settings/BackupManagementTab').then(module => ({ default: module.BackupManagementTab })));

// Toggle to control Database Backups section visibility in Settings
const SHOW_BACKUP_SECTION = true;

export const Settings = () => {
  const dispatch = useDispatch();
  const [searchParams, setSearchParams] = useSearchParams();
  const { user } = useSelector((state) => state.auth);
  const isAdminLike = ['admin', 'developer'].includes(user?.role_id);
  const isDeveloper = user?.role_id === 'developer';
  const initialTab = searchParams.get('tab') === 'google-reviews' ? 'google-reviews' : 'shop';
  const [activeTab, setActiveTab] = useState(initialTab); // 'appearance' | 'shop' | 'users' | 'notifications' | 'google-reviews'
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const gbpConnected = searchParams.get('gbp_connected');
    const gbpError = searchParams.get('gbp_error');
    const tabParam = searchParams.get('tab');
    if (tabParam === 'google-reviews') {
      setActiveTab('google-reviews');
    }
    if (gbpConnected === '1') {
      toast.success('Google Account connected! Select your Business Profile location below.');
      setSearchParams({ tab: 'google-reviews' }, { replace: true });
    } else if (gbpError) {
      toast.error(gbpError);
      setSearchParams({ tab: 'google-reviews' }, { replace: true });
    }
  }, [searchParams, setSearchParams]);
  const [shop, setShop] = useState({});
  const [notifications, setNotifications] = useState({});
  const [usersList, setUsersList] = useState([]); // current page only
  const [usersTotal, setUsersTotal] = useState(0);
  const [userCounts, setUserCounts] = useState({});
  const [isSaving, setIsSaving] = useState(false);

  // User search & filter
  const [userSearch, setUserSearch] = useState('');
  const debouncedUserSearch = useDebounce(userSearch, 500);
  const [roleFilter, setRoleFilter] = useState('ALL');
  const [userPage, setUserPage] = useState(1);
  const [userPageSize, setUserPageSize] = useState(10);
  const [userSelectedIds, setUserSelectedIds] = useState([]);
  const [isBulkDeletingUsers, setIsBulkDeletingUsers] = useState(false);

  // New user modal
  const [isAddUserOpen, setIsAddUserOpen] = useState(false);
  const [newUserEmail, setNewUserEmail] = useState('');
  const [newUserName, setNewUserName] = useState('');
  const [newUserPassword, setNewUserPassword] = useState('');
  const [showNewUserPassword, setShowNewUserPassword] = useState(false);
  const [newUserPhone, setNewUserPhone] = useState('');
  const [newUserRole, setNewUserRole] = useState('technician');

  // WhatsApp Modal & Unlink state
  const [showWaModal, setShowWaModal] = useState(false);
  const [waStatus, setWaStatus] = useState({ isConnected: false });
  const [isUnlinkingWa, setIsUnlinkingWa] = useState(false);

  // Custom Sender Email state
  const [isEditingSenderEmail, setIsEditingSenderEmail] = useState(false);
  const [senderEmailInput, setSenderEmailInput] = useState('');
  const [isSavingSenderEmail, setIsSavingSenderEmail] = useState(false);
  const [isSendingTestEmail, setIsSendingTestEmail] = useState(false);

  // Shop Logo & Instagram QR Upload state
  const [isUploadingLogo, setIsUploadingLogo] = useState(false);
  const [isUploadingLogoDark, setIsUploadingLogoDark] = useState(false);
  const [isUploadingInstagramQr, setIsUploadingInstagramQr] = useState(false);
  const [instagramQrPreview, setInstagramQrPreview] = useState('');
  const [isGeneratingQr, setIsGeneratingQr] = useState(false);
  const logoInputRef = useRef(null);
  const logoDarkInputRef = useRef(null);
  const instagramQrInputRef = useRef(null);

  // Automatically resolve Instagram QR preview from direct image OR auto-generate from profile link/handle
  const instagramQrSource = getInstagramQrSource(shop);
  useEffect(() => {
    const raw = instagramQrSource;
    if (!raw) {
      setInstagramQrPreview('');
      return;
    }

    const pathWithoutQuery = raw.split('?')[0].toLowerCase();
    const isDirectImage =
      raw.startsWith('data:image/') ||
      raw.includes('/uploads/') ||
      raw.includes('/api/upload') ||
      /\.(png|jpe?g|webp|svg|gif|bmp)$/i.test(pathWithoutQuery);

    if (isDirectImage) {
      setInstagramQrPreview(raw);
      return;
    }

    // It's an Instagram web link, profile URL, or handle -> generate scannable QR code!
    let targetLink = raw;
    if (targetLink.startsWith('@')) {
      targetLink = `https://www.instagram.com/${targetLink.slice(1)}/`;
    } else if (!targetLink.startsWith('http://') && !targetLink.startsWith('https://')) {
      targetLink = `https://${targetLink}`;
    }

    setIsGeneratingQr(true);
    QRCode.toDataURL(targetLink, {
      width: 240,
      margin: 1,
      color: {
        dark: '#000000',
        light: '#ffffff',
      },
    })
      .then((dataUrl) => {
        setInstagramQrPreview(dataUrl);
      })
      .catch((err) => {
        console.error('Failed to generate Instagram QR from link:', err);
        setInstagramQrPreview('');
      })
      .finally(() => {
        setIsGeneratingQr(false);
      });
  }, [instagramQrSource]);

  const validateAndUploadImage = async (file, fieldName) => {
    if (!file) return;

    // Validate file type
    const validMimeTypes = ['image/jpeg', 'image/png', 'image/webp', 'image/jpg'];
    if (!validMimeTypes.includes(file.type)) {
      toast.error('Invalid file type! Please upload PNG, JPG, or WEBP.');
      return;
    }

    // Validate file size (max 5MB)
    const maxSize = 5 * 1024 * 1024;
    if (file.size > maxSize) {
      toast.error('File too large! Max file size allowed is 5MB.');
      return;
    }

    try {
      if (fieldName === 'logo_url' || fieldName === 'logo_url_dark') {
        if (fieldName === 'logo_url_dark') {
          setIsUploadingLogoDark(true);
        } else {
          setIsUploadingLogo(true);
        }
      } else {
        setIsUploadingInstagramQr(true);
      }

      const res = await settingsService.uploadImage(file);
      const uploadedUrl = res?.file_url || res?.data?.file_url || (typeof res === 'string' ? res : '');

      if (!uploadedUrl) {
        throw new Error('Upload succeeded but no image URL was returned.');
      }

      setShop((prev) => ({
        ...prev,
        [fieldName]: uploadedUrl,
      }));

      toast.success(
        fieldName === 'logo_url_dark'
          ? 'Dark theme logo uploaded successfully! Click "Save Shop Profile" to save.'
          : fieldName === 'logo_url'
            ? 'Shop logo uploaded successfully! Click "Save Shop Profile" to save.'
            : 'Instagram QR code uploaded successfully! Click "Save Shop Profile" to save.'
      );
    } catch (err) {
      console.error('Image upload failed:', err);
      toast.error(err.response?.data?.message || err.message || 'Failed to upload image. Please try again.');
    } finally {
      if (fieldName === 'logo_url_dark') {
        setIsUploadingLogoDark(false);
      } else if (fieldName === 'logo_url') {
        setIsUploadingLogo(false);
      } else {
        setIsUploadingInstagramQr(false);
      }
    }
  };

  const handleRemoveImage = (fieldName) => {
    setShop((prev) => ({
      ...prev,
      [fieldName]: '',
    }));
    toast.success(
      fieldName === 'logo_url_dark'
        ? 'Dark theme logo cleared'
        : fieldName === 'logo_url'
          ? 'Shop logo cleared'
          : 'Instagram QR cleared'
    );
  };

  // Theme Context
  const {
    spatialStyle,
    setSpatialStyle,
    themeMode,
    setThemeMode,
    effectiveTheme,
    animations,
    setAnimations,
    resetDefaults,
  } = useTheme();

  const fetchWaStatus = async () => {
    try {
      const apiBase = API_BASE_URL;
      const token = localStorage.getItem('token');
      const res = await fetch(`${apiBase}/whatsapp/status`, {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      });
      const data = await res.json();
      if (data?.success) {
        setWaStatus(data.data);
      }
    } catch {
      // silent
    }
  };

  // refreshUsers: reload the staff list too (after add/delete user). Skipped on mount,
  // where the users effect below already performs the initial load.
  const fetchSettings = async ({ refreshUsers = true } = {}) => {
    try {
      setLoading(true);
      const settingsData = await settingsService.getSettings();
      setShop(settingsData.shop || {});
      setNotifications(settingsData.notifications || {});
      if (refreshUsers) fetchUsersRef.current?.();
    } catch {
      toast.error('Failed to load settings');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchSettings({ refreshUsers: false });
  }, []);

  // ---- Staff & Users: server-side pagination / search / role filter ----
  const usersRequestIdRef = useRef(0);
  const fetchUsers = useCallback(async () => {
    const requestId = ++usersRequestIdRef.current;
    try {
      const res = await authService.getUsersPage({
        limit: userPageSize,
        offset: (userPage - 1) * userPageSize,
        search: debouncedUserSearch.trim(),
        role: roleFilter,
      });
      if (requestId !== usersRequestIdRef.current) return;
      const rows = res?.users || [];
      const total = res?.total ?? rows.length;
      if (rows.length === 0 && userPage > 1 && total > 0) {
        setUserPage(Math.max(1, Math.ceil(total / userPageSize)));
        return;
      }
      setUsersList(rows);
      setUsersTotal(total);
      setUserCounts(res?.counts || {});
    } catch {
      if (requestId === usersRequestIdRef.current) setUsersList([]);
    }
  }, [userPage, userPageSize, debouncedUserSearch, roleFilter]);

  // fetchSettings() (called after add/delete user) refreshes the current users page via this ref
  const fetchUsersRef = useRef(null);
  fetchUsersRef.current = fetchUsers;

  useEffect(() => {
    fetchUsers();
  }, [fetchUsers]);

  useEffect(() => {
    if (activeTab === 'notifications') fetchWaStatus();
  }, [activeTab]);

  // New search text → back to page 1
  useEffect(() => {
    setUserPage(1);
  }, [debouncedUserSearch]);

  const handleSaveShopProfile = async (e) => {
    e.preventDefault();
    try {
      setIsSaving(true);
      const savedShop = await settingsService.updateShopProfile(shop);
      setShop(savedShop);
      dispatch(setShopProfile(savedShop));
      toast.success('Shop profile updated successfully!');
    } catch (err) {
      toast.error(err.message || 'Failed to update shop profile');
    } finally {
      setIsSaving(false);
    }
  };

  const handleToggleNotification = async (channelKey, value) => {
    try {
      const updatedConfig = {
        ...notifications,
        [channelKey]: value,
      };
      setNotifications(updatedConfig);
      await settingsService.updateNotifications({
        email_enabled: channelKey === 'email_enabled' ? value : notifications.email_enabled,
        sms_enabled: false,
        whatsapp_enabled: channelKey === 'whatsapp_enabled' ? value : notifications.whatsapp_enabled,
        sender_email: notifications.sender_email || notifications.brevo_sender,
      });
      toast.success('Notification preference updated.');
    } catch {
      toast.error('Failed to update notification setting');
    }
  };

  const handleSaveSenderEmail = async (e) => {
    e?.preventDefault();
    const trimmed = senderEmailInput.trim();
    if (!trimmed) {
      toast.error('Please enter an email address');
      return;
    }
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!emailRegex.test(trimmed)) {
      toast.error('Please enter a valid email address');
      return;
    }

    try {
      setIsSavingSenderEmail(true);
      await settingsService.updateNotifications({
        email_enabled: notifications.email_enabled,
        sms_enabled: false,
        whatsapp_enabled: notifications.whatsapp_enabled,
        sender_email: trimmed,
        brevo_sender: trimmed,
      });
      setNotifications((prev) => ({
        ...prev,
        sender_email: trimmed,
        brevo_sender: trimmed,
      }));
      toast.success('Sender email updated successfully');
      setIsEditingSenderEmail(false);
    } catch (err) {
      toast.error(err.message || 'Failed to update sender email');
    } finally {
      setIsSavingSenderEmail(false);
    }
  };

  const handleSendTestEmail = async () => {
    setIsSendingTestEmail(true);
    try {
      const targetEmail = notifications.sender_email || shop?.email || '';
      if (!targetEmail) {
        toast.error('Set a sender email (or shop email) first, then send the test email.');
        return;
      }
      const res = await settingsService.testEmail(targetEmail);
      toast.success(res?.message || `Test email dispatched to ${targetEmail}! Check inbox and spam folders.`);
    } catch (err) {
      toast.error(err?.response?.data?.message || err?.message || 'Failed to dispatch test email.');
    } finally {
      setIsSendingTestEmail(false);
    }
  };

  const handleUnlinkWhatsApp = async () => {
    const result = await Swal.fire({
      title: 'Unlink WhatsApp Device?',
      text: 'Are you sure you want to unlink your connected WhatsApp session? Automated messages will stop until reconnected.',
      icon: 'warning',
      showCancelButton: true,
      confirmButtonColor: '#ef4444',
      cancelButtonColor: '#6b7280',
      confirmButtonText: 'Yes, Unlink Device',
      cancelButtonText: 'Cancel',
    });

    if (!result.isConfirmed) return;

    try {
      setIsUnlinkingWa(true);
      const apiBase = API_BASE_URL;
      const token = localStorage.getItem('token');
      const res = await fetch(`${apiBase}/whatsapp/disconnect`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
      });
      const data = await res.json();
      if (data?.success) {
        toast.success('WhatsApp session unlinked successfully');
        setWaStatus({ isConnected: false });
        await fetchWaStatus();
      } else {
        toast.error(data?.message || 'Failed to disconnect WhatsApp');
      }
    } catch {
      toast.error('Failed to unlink WhatsApp device');
    } finally {
      setIsUnlinkingWa(false);
    }
  };

  const handleCreateUser = async (e) => {
    e.preventDefault();
    try {
      setIsSaving(true);
      await authService.createUser({
        full_name: newUserName,
        email: newUserEmail,
        password: newUserPassword,
        phone: newUserPhone,
        role_id: newUserRole,
      });
      toast.success(`User "${newUserName}" created successfully!`);
      setIsAddUserOpen(false);
      setNewUserName('');
      setNewUserEmail('');
      setNewUserPassword('');
      setShowNewUserPassword(false);
      setNewUserPhone('');
      setNewUserRole('technician');
      fetchSettings();
    } catch (err) {
      toast.error(err.message || 'Failed to create user');
    } finally {
      setIsSaving(false);
    }
  };

  const handleConfirmResetAppearance = () => {
    Swal.fire({
      title: 'Reset Appearance to Defaults?',
      text: 'This will restore Dark Spatial style, Dark mode, and Full animations.',
      icon: 'warning',
      showCancelButton: true,
      confirmButtonColor: '#0284c7',
      cancelButtonColor: '#64748b',
      confirmButtonText: 'Yes, Reset',
    }).then((result) => {
      if (result.isConfirmed) {
        resetDefaults();
        toast.success('Appearance reset to default settings.');
      }
    });
  };

  // User Deletion Handlers
  const handleDeleteUser = async (u) => {
    if (u.id === user?.id) {
      toast.error('You cannot delete your own account.');
      return;
    }

    const result = await Swal.fire({
      title: 'Delete Staff Member?',
      text: `Are you sure you want to remove "${u.full_name || u.email}"? This action cannot be undone.`,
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
        await authService.deleteUser(u.id);
        toast.success(`User ${u.full_name || u.email} deleted`);
        setUserSelectedIds((prev) => prev.filter((id) => id !== u.id));
        fetchSettings();
      } catch (err) {
        toast.error(err.message || 'Failed to delete user');
      }
    }
  };

  const handleBulkDeleteUsers = async () => {
    if (isBulkDeletingUsers) return;
    const validIds = userSelectedIds.filter((id) => id && id !== user?.id);
    if (validIds.length === 0) {
      toast.error('Please select at least one staff account to delete.');
      return;
    }

    const result = await Swal.fire({
      title: `Delete ${validIds.length} Staff Member(s)?`,
      text: 'Selected staff accounts will lose login access immediately. This action cannot be undone.',
      icon: 'warning',
      showCancelButton: true,
      confirmButtonColor: '#e11d48',
      cancelButtonColor: '#64748b',
      confirmButtonText: `Delete ${validIds.length} Users`,
      cancelButtonText: 'Cancel',
      background: 'var(--spatial-card-bg, #0f172a)',
      color: 'var(--spatial-text-title, #f8fafc)',
    });

    if (result.isConfirmed) {
      try {
        setIsBulkDeletingUsers(true);
        const res = await authService.bulkDeleteUsers(validIds);
        toast.success(res.message || `Deleted ${validIds.length} users`);
        setUserSelectedIds([]);
        fetchSettings();
      } catch (err) {
        toast.error(err.message || 'Failed to delete selected users');
      } finally {
        setIsBulkDeletingUsers(false);
      }
    }
  };

  // Users come from the backend already filtered (search/role, developer accounts hidden
  // from non-developers) and paginated; usersList holds only the current page.
  const visibleUsersCount = userCounts.ALL ?? usersTotal;
  const paginatedUsers = usersList;
  const totalUserPages = Math.ceil(usersTotal / userPageSize) || 1;

  const selectableUsers = isAdminLike
    ? paginatedUsers.filter((u) => u.id !== user?.id)
    : [];
  const selectedDeletableIds = userSelectedIds.filter((id) => id && id !== user?.id);

  const isAllCurrentPageUsersSelected =
    selectableUsers.length > 0 &&
    selectableUsers.every((u) => userSelectedIds.includes(u.id));

  const handleSelectAllUsers = (e) => {
    if (!isAdminLike) return;
    if (e.target.checked) {
      const pageIds = selectableUsers.map((u) => u.id);
      setUserSelectedIds(Array.from(new Set([...selectedDeletableIds, ...pageIds])));
    } else {
      const pageIdSet = new Set(selectableUsers.map((u) => u.id));
      setUserSelectedIds(selectedDeletableIds.filter((id) => !pageIdSet.has(id)));
    }
  };

  const handleToggleUser = (id) => {
    if (!isAdminLike || !id || id === user?.id) return;
    setUserSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  if (loading) {
    return <DetailSkeleton />;
  }

  // Visual card definitions for the three spatial styles
  const styleCards = [
    {
      id: SPATIAL_STYLES.DARK_SPATIAL,
      name: 'Dark Spatial',
      badge: 'Futuristic & Polished',
      description:
        'Deep charcoal backgrounds, layered floating cards, subtle elevation, and soft cyan accent lighting for a premium SaaS workflow.',
      previewBg: 'bg-[#090d16]',
      previewCard: 'bg-[#0f172a] border border-white/10 shadow-lg',
      previewAccent: 'bg-sky-400',
      previewText: 'text-slate-200',
      previewMuted: 'text-slate-400',
    },
    {
      id: SPATIAL_STYLES.CLEAN_LIGHT,
      name: 'Clean Light',
      badge: 'Minimal & High Contrast',
      description:
        'White and soft-gray layered surfaces with natural elevation, delicate borders, and executive blue accents. Perfect for bright environments.',
      previewBg: 'bg-[#f8fafc]',
      previewCard: 'bg-white border border-slate-200 shadow-sm',
      previewAccent: 'bg-primary-600',
      previewText: 'text-slate-800',
      previewMuted: 'text-slate-500',
    },
    {
      id: SPATIAL_STYLES.FUTURISTIC_GLASS,
      name: 'Futuristic Glass',
      badge: 'Frosted Translucent',
      description:
        'Layered frosted-glass panels, depth-aware shadows, ambient holographic cyan & violet edge glows, and strict readability.',
      previewBg: 'bg-[#050814]',
      previewCard: 'bg-slate-900/60 backdrop-blur-md border border-cyan-400/30 shadow-cyan-950/40 shadow-xl',
      previewAccent: 'bg-gradient-to-r from-cyan-400 to-purple-400',
      previewText: 'text-white',
      previewMuted: 'text-cyan-200/70',
    },
  ];

  return (
    <div className="space-y-6 w-full">
      {/* Page Title & Context */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-2xl sm:text-3xl font-black text-[var(--spatial-text-title)] tracking-tight">
            Workshop & System Settings
          </h2>
          <p className="text-xs text-[var(--spatial-text-muted)] mt-1">
            Customize spatial appearance, business profile, technician team access, and multi-channel notification dispatchers
          </p>
        </div>
      </div>

      {/* Modern Segmented Navigation Tabs */}
      <div className="flex items-center gap-1.5 p-1.5 rounded-2xl bg-[var(--spatial-bg-card-subtle)] border border-[var(--spatial-border)] overflow-x-auto">
       

        <button
          type="button"
          onClick={() => setActiveTab('shop')}
          className={`flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-semibold whitespace-nowrap transition-all cursor-pointer active:scale-98 ${
            activeTab === 'shop'
              ? 'bg-apple-blue text-white shadow-xs'
              : 'text-[var(--spatial-text-muted)] hover:text-[var(--spatial-text-title)] hover:bg-[var(--spatial-border)]/30'
          }`}
        >
          <Store className="w-4 h-4" />
          <span>Shop Profile</span>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('users')}
          className={`flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-semibold whitespace-nowrap transition-all cursor-pointer active:scale-98 ${
            activeTab === 'users'
              ? 'bg-apple-blue text-white shadow-xs'
              : 'text-[var(--spatial-text-muted)] hover:text-[var(--spatial-text-title)] hover:bg-[var(--spatial-border)]/30'
          }`}
        >
          <Users className="w-4 h-4" />
          <span>Staff & Users ({visibleUsersCount})</span>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('notifications')}
          className={`flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-semibold whitespace-nowrap transition-all cursor-pointer active:scale-98 ${
            activeTab === 'notifications'
              ? 'bg-apple-blue text-white shadow-xs'
              : 'text-[var(--spatial-text-muted)] hover:text-[var(--spatial-text-title)] hover:bg-[var(--spatial-border)]/30'
          }`}
        >
          <Bell className="w-4 h-4" />
          <span>Notifications & WhatsApp</span>
        </button>

        {isAdminLike && (
          <button
            type="button"
            onClick={() => setActiveTab('google-reviews')}
            className={`flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-semibold whitespace-nowrap transition-all cursor-pointer active:scale-98 ${
              activeTab === 'google-reviews'
                ? 'bg-apple-blue text-white shadow-xs'
                : 'text-[var(--spatial-text-muted)] hover:text-[var(--spatial-text-title)] hover:bg-[var(--spatial-border)]/30'
            }`}
          >
            <Star className="w-4 h-4" />
            <span>Google Reviews Auto-Reply</span>
          </button>
        )}

         <button
          type="button"
          onClick={() => setActiveTab('appearance')}
          className={`flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-semibold whitespace-nowrap transition-all cursor-pointer active:scale-98 ${
            activeTab === 'appearance'
              ? 'bg-apple-blue text-white shadow-xs'
              : 'text-[var(--spatial-text-muted)] hover:text-[var(--spatial-text-title)] hover:bg-[var(--spatial-border)]/30'
          }`}
        >
          <Palette className="w-4 h-4" />
          <span>Appearance & Spatial UI</span>
        </button>

        {SHOW_BACKUP_SECTION && isDeveloper && (
          <button
            type="button"
            onClick={() => setActiveTab('backups')}
            className={`flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-semibold whitespace-nowrap transition-all cursor-pointer active:scale-98 ${
              activeTab === 'backups'
                ? 'bg-apple-blue text-white shadow-xs'
                : 'text-[var(--spatial-text-muted)] hover:text-[var(--spatial-text-title)] hover:bg-[var(--spatial-border)]/30'
            }`}
          >
            <Database className="w-4 h-4" />
            <span>Database Backups</span>
          </button>
        )}
      </div>

      {/* ==================================================================== */}
      {/* TAB 1: APPEARANCE & SPATIAL UI                                       */}
      {/* ==================================================================== */}
      {activeTab === 'appearance' && (
        <div key="appearance" className="spatial-tab-pane space-y-6">
          {/* Style Selector Section */}
          <Card
            title="Spatial UI Design Styles"
            subtitle="Choose between three crafted spatial computing themes. Applied immediately without page reload."
            action={
              <button
                type="button"
                onClick={handleConfirmResetAppearance}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold text-[var(--spatial-text-muted)] hover:text-[var(--spatial-text-title)] hover:bg-[var(--spatial-bg-card-subtle)] border border-[var(--spatial-border)] transition-colors active:scale-95"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>Reset to Default</span>
              </button>
            }
          >
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              {styleCards.map((sc) => {
                const isSelected = spatialStyle === sc.id;
                return (
                  <div
                    key={sc.id}
                    onClick={() => {
                      setSpatialStyle(sc.id);
                      toast.success(`Applied ${sc.name} style!`);
                    }}
                    className={`relative rounded-2xl p-4 cursor-pointer transition-all duration-200 flex flex-col justify-between border ${
                      isSelected
                        ? 'border-sky-400 bg-[var(--spatial-bg-card-subtle)] ring-2 ring-sky-500/30 shadow-lg shadow-sky-950/20'
                        : 'border-[var(--spatial-border)] bg-[var(--spatial-bg-card)] hover:border-[var(--spatial-border-hover)] hover:-translate-y-1'
                    }`}
                  >
                    {/* Active Checkmark Pill */}
                    {isSelected && (
                      <div className="absolute top-3 right-3 flex items-center gap-1 px-2 py-0.5 rounded-full bg-sky-500 text-white text-[10px] font-bold shadow-sm">
                        <Check className="w-3 h-3" />
                        <span>Active</span>
                      </div>
                    )}

                    <div>
                      {/* Mini Preview Box */}
                      <div
                        className={`w-full h-28 rounded-xl p-3 mb-3 relative overflow-hidden flex flex-col justify-between ${sc.previewBg}`}
                      >
                        <div className="flex items-center justify-between">
                          <div className="w-12 h-2 rounded-full bg-slate-500/30" />
                          <div className={`w-3 h-3 rounded-full ${sc.previewAccent}`} />
                        </div>
                        <div className={`p-2 rounded-lg ${sc.previewCard} flex items-center justify-between`}>
                          <div className="space-y-1">
                            <div className="w-16 h-2 rounded bg-slate-400/30" />
                            <div className="w-10 h-1.5 rounded bg-slate-400/20" />
                          </div>
                          <div className={`px-2 py-0.5 rounded text-[9px] font-bold ${sc.previewAccent} text-white`}>
                            ₹1,450
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center gap-2">
                        <h4 className="font-bold text-sm text-[var(--spatial-text-title)]">{sc.name}</h4>
                        <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-sky-500/10 text-sky-400 border border-sky-400/20">
                          {sc.badge}
                        </span>
                      </div>
                      <p className="text-xs text-[var(--spatial-text-muted)] mt-1.5 leading-relaxed">
                        {sc.description}
                      </p>
                    </div>

                    <div className="mt-4 pt-3 border-t border-[var(--spatial-border)] flex items-center justify-between">
                      <span className="text-[11px] font-mono text-[var(--spatial-text-muted)]">
                        {isSelected ? 'Currently Applied' : 'Click to Apply'}
                      </span>
                      <button
                        type="button"
                        className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-all ${
                          isSelected
                            ? 'bg-sky-500 text-white font-bold'
                            : 'border border-[var(--spatial-border)] text-[var(--spatial-text-title)] hover:bg-[var(--spatial-bg-card-hover)]'
                        }`}
                      >
                        {isSelected ? 'Applied' : 'Select'}
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </Card>

          {/* Theme Mode & Animation Preferences */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {/* Color Mode Selector */}
            <Card title="Color Mode System" subtitle="Independent from design style">
              <div className="grid grid-cols-3 gap-2 text-center">
                {[
                  { mode: THEME_MODES.LIGHT, label: 'Light', icon: Sun, desc: 'Daylight clarity' },
                  { mode: THEME_MODES.DARK, label: 'Dark', icon: Moon, desc: 'Low eye strain' },
                  { mode: THEME_MODES.SYSTEM, label: 'System', icon: Laptop, desc: 'Follows OS' },
                ].map(({ mode, label, icon: Icon, desc }) => {
                  const isSelected = themeMode === mode;
                  return (
                    <button
                      key={mode}
                      type="button"
                      onClick={() => {
                        setThemeMode(mode);
                        toast.success(`Color mode switched to ${label}!`);
                      }}
                      className={`p-3 rounded-xl border flex flex-col items-center justify-center gap-1.5 transition-all duration-150 cursor-pointer ${
                        isSelected
                          ? 'border-sky-400 bg-sky-500/15 text-sky-400 ring-2 ring-sky-500/20 -translate-y-0.5 shadow-sm'
                          : 'spatial-inner-box text-[var(--spatial-text-body)] hover:border-sky-400/50'
                      }`}
                    >
                      <Icon className="w-5 h-5" />
                      <span className="text-xs font-bold">{label}</span>
                      <span className="text-[10px] text-[var(--spatial-text-muted)] leading-tight">{desc}</span>
                    </button>
                  );
                })}
              </div>
              <p className="text-[11px] text-[var(--spatial-text-muted)] mt-3">
                Effective Theme: <strong className="text-[var(--spatial-text-title)] uppercase font-mono">{effectiveTheme}</strong>
              </p>
            </Card>

            {/* Animation Preference */}
            <Card title="Motion & Micro-Interactions" subtitle="Control spring transitions & GPU effects" hover={false}>
              <div className="grid grid-cols-2 gap-2">
                {[
                  {
                    pref: ANIMATION_PREFERENCES.FULL,
                    label: 'Full Animations',
                    icon: Sparkles,
                    desc: 'Smooth hover lifts, tactile button springs, modal transitions',
                  },
                  {
                    pref: ANIMATION_PREFERENCES.REDUCED,
                    label: 'Reduced Motion',
                    icon: Sliders,
                    desc: 'Instant transitions, minimal transforms for accessibility',
                  },
                ].map(({ pref, label, icon: Icon, desc }) => {
                  const isSelected = animations === pref;
                  return (
                    <button
                      key={pref}
                      type="button"
                      onClick={() => {
                        setAnimations(pref);
                        toast.success(`${label} preference applied!`);
                      }}
                      className={`p-3 rounded-xl border text-left flex flex-col justify-between transition-all duration-150 cursor-pointer ${
                        isSelected
                          ? 'border-sky-400 bg-sky-500/15 text-sky-400 ring-2 ring-sky-500/20 -translate-y-0.5 shadow-sm'
                          : 'spatial-inner-box text-[var(--spatial-text-body)] hover:border-sky-400/50'
                      }`}
                    >
                      <div className="flex items-center justify-between mb-1">
                        <Icon className="w-4 h-4" />
                        {isSelected && <Check className="w-3.5 h-3.5 text-sky-400" />}
                      </div>
                      <span className="text-xs font-bold text-[var(--spatial-text-title)]">{label}</span>
                      <span className="text-[10px] text-[var(--spatial-text-muted)] mt-0.5 leading-snug">{desc}</span>
                    </button>
                  );
                })}
              </div>
            </Card>
          </div>
        </div>
      )}

      {/* ==================================================================== */}
      {/* TAB 2: SHOP PROFILE                                                  */}
      {/* ==================================================================== */}
      {activeTab === 'shop' && (
        <div key="shop" className="spatial-tab-pane">
          <Card
            title="Shop Profile & Business Details"
            subtitle="Printed on Job Sheets, Invoices, and sent in delivery notifications. Leave a field blank to use its demo details."
          >
          <form onSubmit={handleSaveShopProfile} className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-bold text-[var(--spatial-text-title)] uppercase mb-1">
                  Shop Name
                </label>
                <input
                  type="text"
                  placeholder={DEMO_SHOP.name}
                  value={shop.name || ''}
                  onChange={(e) => setShop({ ...shop, name: e.target.value })}
                  className="w-full px-3 py-2 spatial-input rounded-xl text-xs"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-[var(--spatial-text-title)] uppercase mb-1">
                  Tagline / Slogan
                </label>
                <input
                  type="text"
                  value={shop.tagline || ''}
                  placeholder={DEMO_SHOP.tagline}
                  onChange={(e) => setShop({ ...shop, tagline: e.target.value })}
                  className="w-full px-3 py-2 spatial-input rounded-xl text-xs"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-[var(--spatial-text-title)] uppercase mb-1">
                  Business Phone
                </label>
                <input
                  type="text"
                  placeholder={DEMO_SHOP.phone}
                  value={shop.phone || ''}
                  onChange={(e) => setShop({ ...shop, phone: e.target.value })}
                  className="w-full px-3 py-2 spatial-input rounded-xl text-xs"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-[var(--spatial-text-title)] uppercase mb-1">
                  Support Email
                </label>
                <input
                  type="email"
                  placeholder={DEMO_SHOP.email}
                  value={shop.email || ''}
                  onChange={(e) => setShop({ ...shop, email: e.target.value })}
                  className="w-full px-3 py-2 spatial-input rounded-xl text-xs"
                />
              </div>

              <div className="sm:col-span-2">
                <label className="block text-xs font-bold text-[var(--spatial-text-title)] uppercase mb-1">
                  Shop Physical Address
                </label>
                <input
                  type="text"
                  placeholder={DEMO_SHOP.address}
                  value={shop.address || ''}
                  onChange={(e) => setShop({ ...shop, address: e.target.value })}
                  className="w-full px-3 py-2 spatial-input rounded-xl text-xs"
                />
              </div>

              <div className="sm:col-span-2 grid grid-cols-1 sm:grid-cols-3 gap-4">
                {[
                  ['website', 'Website', 'example.com'],
                  ['instagram_url', 'Instagram Profile', '@yourshop'],
                  ['facebook_url', 'Facebook Page', 'facebook.com/yourshop'],
                  ['google_review_url', 'Google Review Link', 'Paste your shop review link'],
                ].map(([field, label, placeholder]) => (
                  <div key={field}>
                    <label htmlFor={`shop-${field}`} className="block text-xs font-bold text-[var(--spatial-text-title)] uppercase mb-1">{label}</label>
                    <input id={`shop-${field}`} type="text" placeholder={placeholder} value={shop[field] || ''}
                      onChange={e => setShop({ ...shop, [field]: e.target.value })}
                      className="w-full px-3 py-2 spatial-input rounded-xl text-xs" />
                  </div>
                ))}
                <p className="sm:col-span-3 text-[10px] text-[var(--spatial-text-muted)]">Optional. These links appear on documents and customer communications. Leave blank to hide them.</p>
              </div>

              <div>
                <label className="block text-xs font-bold text-[var(--spatial-text-title)] uppercase mb-1">
                  Tax / VAT / GST Number
                </label>
                <input
                  type="text"
                  value={shop.tax_number || ''}
                  onChange={(e) => setShop({ ...shop, tax_number: e.target.value })}
                  className="w-full px-3 py-2 spatial-input rounded-xl text-xs font-mono"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-[var(--spatial-text-title)] uppercase mb-1">
                  Currency Symbol
                </label>
                <input
                  type="text"
                  value={shop.currency_symbol || '₹'}
                  onChange={(e) => setShop({ ...shop, currency_symbol: e.target.value })}
                  className="w-full px-3 py-2 spatial-input rounded-xl text-xs font-mono"
                />
              </div>

              {/* Branding Assets: Shop Logo & Instagram Profile QR Code */}
              <div className="sm:col-span-2 grid grid-cols-1 md:grid-cols-2 gap-4 p-4 rounded-2xl bg-[var(--spatial-bg-card-subtle)] border border-[var(--spatial-border)]">
                {/* 1. Shop Logo Input & Upload (White / Light Theme) */}
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <label className="text-xs font-bold text-[var(--spatial-text-title)] uppercase flex items-center gap-1.5">
                      <ImageIcon className="w-3.5 h-3.5 text-sky-500" />
                      <span>White / Light Theme Logo</span>
                    </label>
                    {shop.logo_url && (
                      <button
                        type="button"
                        onClick={() => handleRemoveImage('logo_url')}
                        className="text-[11px] font-semibold text-rose-500 hover:text-rose-600 flex items-center gap-1 transition-colors cursor-pointer"
                      >
                        <Trash2 className="w-3 h-3" /> Clear
                      </button>
                    )}
                  </div>

                  <div className="flex items-center gap-3">
                    {/* Logo Preview */}
                    <div className="w-16 h-16 rounded-xl border border-[var(--spatial-border)] bg-[var(--spatial-bg-card)] flex items-center justify-center overflow-hidden shrink-0 shadow-inner">
                      {shop.logo_url ? (
                        <img
                          src={shop.logo_url}
                          alt="Shop Logo"
                          className="w-full h-full object-contain p-1"
                          onError={(e) => {
                            e.target.style.display = 'none';
                          }}
                        />
                      ) : (
                        <ImageIcon className="w-6 h-6 text-[var(--spatial-text-muted)] opacity-40" />
                      )}
                    </div>

                    {/* Logo Upload & URL */}
                    <div className="flex-1 space-y-1.5">
                      <input
                        type="file"
                        ref={logoInputRef}
                        accept="image/png,image/jpeg,image/jpg,image/webp"
                        className="hidden"
                        onChange={(e) => {
                          const file = e.target.files?.[0];
                          if (file) validateAndUploadImage(file, 'logo_url');
                          e.target.value = '';
                        }}
                      />

                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          disabled={isUploadingLogo}
                          onClick={() => logoInputRef.current?.click()}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold bg-apple-blue text-white hover:bg-apple-blue/90 transition-all cursor-pointer disabled:opacity-50 shadow-xs active:scale-95"
                        >
                          {isUploadingLogo ? (
                            <>
                              <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                              <span>Uploading...</span>
                            </>
                          ) : (
                            <>
                              <Upload className="w-3.5 h-3.5" />
                              <span>Upload Logo</span>
                            </>
                          )}
                        </button>
                      </div>

                      <input
                        type="text"
                        placeholder="Or paste image URL (https://...)"
                        value={shop.logo_url || ''}
                        onChange={(e) => setShop({ ...shop, logo_url: e.target.value })}
                        className="w-full px-2.5 py-1.5 spatial-input rounded-xl text-[11px] font-mono"
                      />
                    </div>
                  </div>
                  <p className="text-[10px] text-[var(--spatial-text-muted)] leading-tight">
                    PNG, JPG, WEBP (Max 5MB). Printed on sales bills, invoices & job sheets.
                  </p>
                </div>

                {/* 1b. Dark Theme Logo Input & Upload */}
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <label className="text-xs font-bold text-[var(--spatial-text-title)] uppercase flex items-center gap-1.5">
                      <ImageIcon className="w-3.5 h-3.5 text-indigo-500" />
                      <span>Dark Theme Logo</span>
                    </label>
                    {shop.logo_url_dark && (
                      <button
                        type="button"
                        onClick={() => handleRemoveImage('logo_url_dark')}
                        className="text-[11px] font-semibold text-rose-500 hover:text-rose-600 flex items-center gap-1 transition-colors cursor-pointer"
                      >
                        <Trash2 className="w-3 h-3" /> Clear
                      </button>
                    )}
                  </div>

                  <div className="flex items-center gap-3">
                    <div className="w-16 h-16 rounded-xl border border-[var(--spatial-border)] bg-[var(--spatial-bg-card)] flex items-center justify-center overflow-hidden shrink-0 shadow-inner">
                      {shop.logo_url_dark ? (
                        <img
                          src={shop.logo_url_dark}
                          loading="lazy"
                          decoding="async"
                          alt="Dark Theme Logo"
                          className="w-full h-full object-contain p-1"
                          onError={(e) => { e.target.style.display = 'none'; }}
                        />
                      ) : (
                        <ImageIcon className="w-6 h-6 text-[var(--spatial-text-muted)] opacity-40" />
                      )}
                    </div>

                    <div className="flex-1 space-y-1.5">
                      <input
                        type="file"
                        ref={logoDarkInputRef}
                        accept="image/png,image/jpeg,image/jpg,image/webp"
                        className="hidden"
                        onChange={(e) => {
                          const file = e.target.files?.[0];
                          if (file) validateAndUploadImage(file, 'logo_url_dark');
                          e.target.value = '';
                        }}
                      />

                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          disabled={isUploadingLogoDark}
                          onClick={() => logoDarkInputRef.current?.click()}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold bg-apple-blue text-white hover:bg-apple-blue/90 transition-all cursor-pointer disabled:opacity-50 shadow-xs active:scale-95"
                        >
                          {isUploadingLogoDark ? (
                            <>
                              <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                              <span>Uploading...</span>
                            </>
                          ) : (
                            <>
                              <Upload className="w-3.5 h-3.5" />
                              <span>Upload Dark Logo</span>
                            </>
                          )}
                        </button>
                      </div>

                      <input
                        type="text"
                        placeholder="Or paste image URL (https://...)"
                        value={shop.logo_url_dark || ''}
                        onChange={(e) => setShop({ ...shop, logo_url_dark: e.target.value })}
                        className="w-full px-2.5 py-1.5 spatial-input rounded-xl text-[11px] font-mono"
                      />
                    </div>
                  </div>
                  <p className="text-[10px] text-[var(--spatial-text-muted)] leading-tight">
                    Shown when the app is in dark mode. PNG, JPG, WEBP (Max 5MB).
                  </p>
                </div>

                {/* 2. Instagram Profile QR Code Input & Upload */}
                <div className="space-y-2">
                  <div className="flex items-center justify-between">
                    <label className="text-xs font-bold text-[var(--spatial-text-title)] uppercase flex items-center gap-1.5">
                      <QrCode className="w-3.5 h-3.5 text-pink-500" />
                      <span>Instagram Profile QR</span>
                      <span className="px-1.5 py-0.2 rounded text-[9px] font-semibold bg-pink-500/15 text-pink-500 border border-pink-500/20">
                        Bill Header
                      </span>
                    </label>
                    {shop.instagram_qr_url && (
                      <button
                        type="button"
                        onClick={() => handleRemoveImage('instagram_qr_url')}
                        className="text-[11px] font-semibold text-rose-500 hover:text-rose-600 flex items-center gap-1 transition-colors cursor-pointer"
                      >
                        <Trash2 className="w-3 h-3" /> Clear
                      </button>
                    )}
                  </div>

                  <div className="flex items-center gap-3">
                    {/* QR Preview */}
                    <div className="w-16 h-16 rounded-xl border border-[var(--spatial-border)] bg-[var(--spatial-bg-card)] flex items-center justify-center overflow-hidden shrink-0 shadow-inner">
                      {isGeneratingQr ? (
                        <RefreshCw className="w-5 h-5 text-pink-500 animate-spin" />
                      ) : instagramQrPreview ? (
                        <img
                          src={instagramQrPreview}
                          loading="lazy"
                          decoding="async"
                          alt="Instagram QR"
                          className="w-full h-full object-contain p-1"
                          onError={() => setInstagramQrPreview('')}
                        />
                      ) : (
                        <QrCode className="w-6 h-6 text-pink-500/40" />
                      )}
                    </div>

                    {/* QR Upload & URL */}
                    <div className="flex-1 space-y-1.5">
                      <input
                        type="file"
                        ref={instagramQrInputRef}
                        accept="image/png,image/jpeg,image/jpg,image/webp"
                        className="hidden"
                        onChange={(e) => {
                          const file = e.target.files?.[0];
                          if (file) validateAndUploadImage(file, 'instagram_qr_url');
                          e.target.value = '';
                        }}
                      />

                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          disabled={isUploadingInstagramQr}
                          onClick={() => instagramQrInputRef.current?.click()}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold bg-gradient-to-r from-purple-500 to-pink-500 text-white hover:opacity-95 transition-all cursor-pointer disabled:opacity-50 shadow-xs active:scale-95"
                        >
                          {isUploadingInstagramQr ? (
                            <>
                              <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                              <span>Uploading...</span>
                            </>
                          ) : (
                            <>
                              <Upload className="w-3.5 h-3.5" />
                              <span>Upload QR Image</span>
                            </>
                          )}
                        </button>
                      </div>

                      <input
                        type="text"
                        placeholder="Paste Instagram profile link (https://...) or QR URL"
                        value={shop.instagram_qr_url || ''}
                        onChange={(e) => setShop({ ...shop, instagram_qr_url: e.target.value })}
                        className="w-full px-2.5 py-1.5 spatial-input rounded-xl text-[11px] font-mono"
                      />
                    </div>
                  </div>
                  <p className="text-[10px] text-[var(--spatial-text-muted)] leading-tight">
                    Uses the Instagram Profile link above when provided. Otherwise, paste a link here or upload a QR image.
                  </p>
                </div>
              </div>

              <div className="sm:col-span-2 grid grid-cols-1 sm:grid-cols-2 gap-4">
                {[
                  ['bank_name', 'Bank Name'], ['account_name', 'Account Holder'],
                  ['account_number', 'Account Number'], ['branch', 'Bank Branch'],
                  ['ifsc', 'IFSC / Routing Code'], ['upi_id', 'UPI ID'],
                ].map(([field, label]) => (
                  <div key={field}>
                    <label htmlFor={`shop-bank-${field}`} className="block text-xs font-bold text-[var(--spatial-text-title)] uppercase mb-1">{label}</label>
                    <input id={`shop-bank-${field}`} type="text" value={shop.bank_details?.[field] || ''}
                      onChange={e => setShop({ ...shop, bank_details: { ...shop.bank_details, [field]: e.target.value } })}
                      className="w-full px-3 py-2 spatial-input rounded-xl text-xs" />
                  </div>
                ))}
              </div>

              <div className="sm:col-span-2">
                <label className="block text-xs font-bold text-[var(--spatial-text-title)] uppercase mb-1">
                  TERMS AND CONDITIONS (Printed on all documents)
                </label>
                <textarea
                  rows={15}
                  value={Array.isArray(shop.terms_conditions) ? shop.terms_conditions.join('\n') : (shop.terms_conditions || '')}
                  onChange={(e) => setShop({ ...shop, terms_conditions: e.target.value })}
                  className="w-full px-3 py-2 spatial-input rounded-xl text-xs"
                  placeholder="Enter terms and conditions that should appear on invoices, job sheets, and all printable documents..."
                />
                <p className="text-[10px] text-[var(--spatial-text-muted)] mt-1">
                  This text will be displayed on all printable documents including invoices and job sheets.
                </p>
              </div>
            </div>

            <div className="flex justify-end pt-3 border-t border-[var(--spatial-border)]">
              <Button type="submit" size="sm" icon={Save} loading={isSaving}>
                Save Shop Profile
              </Button>
            </div>
          </form>
        </Card>
        </div>
      )}

      {/* ==================================================================== */}
      {/* TAB 3: STAFF & TEAM USERS ("Add user on shop setting page")           */}
      {/* ==================================================================== */}
      {activeTab === 'users' && (
        <div key="users" className="spatial-tab-pane space-y-4">
          <Card
            title={`Shop Staff & Technician Accounts (${visibleUsersCount})`}
            subtitle="Manage login credentials and authorization roles for technicians, front desk staff, and shop managers"
            action={
              isAdminLike ? (
                <Button size="sm" icon={Plus} onClick={() => setIsAddUserOpen(true)}>
                  Add New Staff
                </Button>
              ) : null
            }
          >
            {/* Search & Filter Bar */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-4">
              <div className="relative flex-1 max-w-sm">
                <Search className="w-3.5 h-3.5 text-[var(--spatial-text-muted)] absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  placeholder="Search staff by name, email, phone (500ms debounce)..."
                  value={userSearch}
                  onChange={(e) => {
                    setUserSearch(e.target.value);
                    setUserPage(1);
                    setUserSelectedIds([]);
                  }}
                  className="w-full pl-8 pr-8 py-1.5 spatial-input rounded-xl text-xs"
                />
                {userSearch && (
                  <button
                    type="button"
                    onClick={() => {
                      setUserSearch('');
                      setUserPage(1);
                      setUserSelectedIds([]);
                    }}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 p-0.5 text-[var(--spatial-text-muted)] hover:text-[var(--spatial-text-title)] rounded-md transition-colors cursor-pointer"
                    title="Clear search"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>

              <div className="flex items-center gap-2">
                <div className="w-48 sm:w-52">
                  <SpatialSelect
                    value={roleFilter}
                    onChange={(val) => {
                      setRoleFilter(val);
                      setUserPage(1);
                      setUserSelectedIds([]);
                    }}
                    options={[
                      { value: 'ALL', label: `All Roles (${visibleUsersCount})` },
                      { value: 'admin', label: 'Admins' },
                      ...(isDeveloper ? [{ value: 'developer', label: 'Developers' }] : []),
                      { value: 'technician', label: 'Technicians' },
                      { value: 'staff', label: 'Front Desk Staff' },
                    ]}
                  />
                </div>

                {isAdminLike && (
                  <Button size="sm" icon={Plus} onClick={() => setIsAddUserOpen(true)} className="sm:hidden">
                    Add
                  </Button>
                )}
              </div>
            </div>

            {/* Bulk Action Bar for Users */}
            {isAdminLike && (
              <BulkActionBar
                selectedCount={selectedDeletableIds.length}
                onClearSelection={() => setUserSelectedIds([])}
                onBulkDelete={handleBulkDeleteUsers}
                deleteLabel={
                  isBulkDeletingUsers
                    ? 'Deleting...'
                    : `Delete Selected (${selectedDeletableIds.length})`
                }
              />
            )}

            {/* Responsive User Display: Cards on mobile, Sleek Table on Desktop */}
            {usersTotal === 0 ? (
              <EmptyState
                icon={Users}
                title="No staff members found"
                description="Create accounts for technicians and front desk employees to let them manage repairs."
                actionLabel={isAdminLike ? 'Add First Staff Member' : null}
                onAction={() => setIsAddUserOpen(true)}
              />
            ) : (
              <>
                {/* 1. Mobile Cards (< 768px) */}
                <div className="grid grid-cols-1 gap-3 md:hidden">
                  {paginatedUsers.map((u) => {
                    const isSelected = userSelectedIds.includes(u.id);
                    const isCurrentUser = u.id === user?.id;
                    return (
                      <div
                        key={u.id}
                        className={`p-3.5 rounded-xl border border-[var(--spatial-border)] bg-[var(--spatial-bg-card-subtle)] space-y-2.5 transition-colors ${
                          isCurrentUser
                            ? 'border-emerald-400/40 bg-emerald-500/10'
                            : isSelected
                              ? 'bg-sky-500/10 border-sky-500/40'
                              : ''
                        }`}
                      >
                        <div className="flex items-center justify-between">
                          <div className="flex items-center gap-2.5">
                            <input
                              type="checkbox"
                              checked={isSelected}
                              disabled={!isAdminLike || isCurrentUser}
                              onChange={() => handleToggleUser(u.id)}
                              title={isCurrentUser ? 'You cannot delete your own active account' : 'Select staff member'}
                              className="rounded border-[var(--spatial-border)] text-sky-600 focus:ring-sky-500 w-4 h-4 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                            />
                            <div className="w-9 h-9 rounded-full bg-sky-500/20 border border-sky-400/30 flex items-center justify-center text-sky-300 font-bold text-xs uppercase">
                              {u.full_name ? u.full_name.charAt(0) : 'U'}
                            </div>
                            <div>
                              <div className="flex items-center gap-1.5">
                                <p className="font-bold text-xs text-[var(--spatial-text-title)]">{u.full_name}</p>
                                {isCurrentUser && (
                                  <span className="px-1.5 py-0.5 rounded-full text-[9px] font-bold bg-emerald-500/15 text-emerald-400 border border-emerald-400/30">You</span>
                                )}
                              </div>
                              <Badge status={u.role_id} size="sm" />
                            </div>
                          </div>
                          <div className="flex items-center gap-2">
                            <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-500/10 text-emerald-400 border border-emerald-400/20">
                              Active
                            </span>
                            {isAdminLike && u.id !== user?.id && (
                              <button
                                type="button"
                                onClick={() => handleDeleteUser(u)}
                                className="p-1 text-[var(--spatial-text-muted)] hover:text-rose-400 hover:bg-rose-500/10 rounded transition-colors"
                                title="Delete Staff Member"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>
                        </div>

                        <div className="pt-2 border-t border-[var(--spatial-border)] space-y-1 text-xs text-[var(--spatial-text-muted)]">
                          <div className="flex items-center gap-2">
                            <Mail className="w-3.5 h-3.5 text-sky-400 shrink-0" />
                            <span className="truncate font-mono">{u.email}</span>
                          </div>
                          {u.phone && (
                            <div className="flex items-center gap-2">
                              <Phone className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                              <span className="font-mono">{u.phone}</span>
                            </div>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>

                {/* 2. Desktop Table (>= 768px) */}
                <div className="hidden md:block overflow-x-auto table-scrollbar rounded-xl border border-[var(--spatial-border)] pb-1">
                  <table className="w-full text-left text-xs min-w-[850px]">
                    <thead className="bg-[var(--spatial-bg-card-subtle)] border-b border-[var(--spatial-border)] text-[var(--spatial-text-muted)] uppercase font-semibold text-[11px] whitespace-nowrap">
                      <tr>
                        <th className="px-4 py-3 w-10 text-center whitespace-nowrap">
                          <input
                            type="checkbox"
                            checked={isAllCurrentPageUsersSelected}
                            disabled={!isAdminLike || selectableUsers.length === 0}
                            onChange={handleSelectAllUsers}
                            className="rounded border-[var(--spatial-border)] text-sky-600 focus:ring-sky-500 w-4 h-4 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                            title="Select all staff members on this page"
                          />
                        </th>
                        <th className="px-5 py-3 whitespace-nowrap">Team Member</th>
                        <th className="px-5 py-3 whitespace-nowrap">Role</th>
                        <th className="px-5 py-3 whitespace-nowrap">Email Address</th>
                        <th className="px-5 py-3 whitespace-nowrap">Phone</th>
                        <th className="px-5 py-3 text-center whitespace-nowrap">Status</th>
                        <th className="px-5 py-3 text-center whitespace-nowrap">Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--spatial-border)]">
                      {paginatedUsers.map((u) => {
                        const isSelected = userSelectedIds.includes(u.id);
                        const isCurrentUser = u.id === user?.id;
                        return (
                          <tr
                            key={u.id}
                            className={`transition-colors ${
                              isCurrentUser
                                ? 'bg-emerald-500/10 hover:bg-emerald-500/15'
                                : isSelected
                                  ? 'bg-sky-500/10'
                                  : 'hover:bg-[var(--spatial-bg-card-subtle)]'
                            }`}
                          >
                            <td className="px-4 py-3.5 text-center whitespace-nowrap">
                              <input
                                type="checkbox"
                                checked={isSelected}
                                disabled={!isAdminLike || isCurrentUser}
                                onChange={() => handleToggleUser(u.id)}
                                title={isCurrentUser ? 'You cannot delete your own active account' : 'Select staff member'}
                                className="rounded border-[var(--spatial-border)] text-sky-600 focus:ring-sky-500 w-4 h-4 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                              />
                            </td>
                            <td className="px-5 py-3.5 whitespace-nowrap">
                              <div className="flex items-center gap-2.5 whitespace-nowrap">
                                <div className="w-8 h-8 rounded-full bg-sky-500/20 border border-sky-400/30 flex items-center justify-center text-sky-300 font-bold text-xs uppercase shrink-0">
                                  {u.full_name ? u.full_name.charAt(0) : 'U'}
                                </div>
                                <span className="font-bold text-[var(--spatial-text-title)]">{u.full_name}</span>
                                {isCurrentUser && (
                                  <span className="px-1.5 py-0.5 rounded-full text-[9px] font-bold bg-emerald-500/15 text-emerald-400 border border-emerald-400/30">You</span>
                                )}
                              </div>
                            </td>
                            <td className="px-5 py-3.5 whitespace-nowrap">
                              <Badge status={u.role_id} size="sm" />
                            </td>
                            <td className="px-5 py-3.5 font-mono text-[var(--spatial-text-body)] whitespace-nowrap">
                              {u.email}
                            </td>
                            <td className="px-5 py-3.5 font-mono text-[var(--spatial-text-muted)] whitespace-nowrap">
                              {u.phone || '—'}
                            </td>
                            <td className="px-5 py-3.5 text-center whitespace-nowrap">
                              <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-500/10 text-emerald-400 border border-emerald-400/20 whitespace-nowrap">
                                Active
                              </span>
                            </td>
                            <td className="px-5 py-3.5 text-center whitespace-nowrap">
                              {isAdminLike && u.id !== user?.id ? (
                                <button
                                  type="button"
                                  onClick={() => handleDeleteUser(u)}
                                  className="p-1 text-[var(--spatial-text-muted)] hover:text-rose-400 hover:bg-rose-500/10 rounded transition-colors"
                                  title="Delete User"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              ) : (
                                <span className="text-[10px] text-[var(--spatial-text-muted)] font-mono">
                                  {u.id === user?.id ? 'You' : '—'}
                                </span>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>

                {/* Spatial Pagination */}
                <SpatialPagination
                  currentPage={userPage}
                  totalPages={totalUserPages}
                  totalItems={usersTotal}
                  pageSize={userPageSize}
                  pageSizeOptions={[10, 15, 20, 50]}
                  onPageChange={setUserPage}
                  onPageSizeChange={(newSize) => {
                    setUserPageSize(newSize);
                    setUserPage(1);
                  }}
                />
              </>
            )}
          </Card>
        </div>
      )}

      {/* ==================================================================== */}
      {/* TAB 4: NOTIFICATIONS & WHATSAPP                                      */}
      {/* ==================================================================== */}
      {activeTab === 'notifications' && (
        <div key="notifications" className="spatial-tab-pane">
          <Card
            title="Notification Dispatchers"
            subtitle="Customer notification pipelines (Email & WhatsApp)"
          >
          <div className="space-y-4 text-xs">
            {/* WhatsApp Linked Device */}
            <div className="p-4 rounded-xl border border-[var(--spatial-border)] bg-[var(--spatial-bg-card-subtle)] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex-1">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="font-bold text-[var(--spatial-text-title)] flex items-center gap-1.5">
                    <Smartphone className="w-4 h-4 text-emerald-400" />
                    WhatsApp: Linked Device
                  </span>
                  <span
                    className={`px-2.5 py-0.5 rounded-full text-[10px] font-bold border ${
                      waStatus?.isConnected
                        ? 'bg-emerald-500/10 text-emerald-400 border-emerald-400/30'
                        : 'bg-amber-500/10 text-amber-400 border-amber-400/30'
                    }`}
                  >
                    {waStatus?.isConnected
                      ? (waStatus.user?.phone ? `Linked: +${waStatus.user.phone}` : 'Linked')
                      : 'Not Linked (Click to Scan QR)'}
                  </span>
                </div>
                <p className="text-[var(--spatial-text-muted)] text-xs mt-1">
                  Auto-sends delivery invoices & vector PDFs in background directly from your linked device without opening WhatsApp Web.
                </p>
              </div>

              <div className="flex items-center gap-2 sm:gap-3 flex-wrap">
                <button
                  type="button"
                  onClick={() => setShowWaModal(true)}
                  className={`px-3 py-1.5 rounded-xl text-xs font-semibold flex items-center gap-1.5 shadow-xs transition-colors cursor-pointer ${
                    waStatus?.isConnected
                      ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-400/30 hover:bg-emerald-500/25'
                      : 'spatial-btn-primary'
                  }`}
                >
                  <QrCode className="w-3.5 h-3.5" />
                  <span>{waStatus?.isConnected ? 'Manage WhatsApp' : 'Scan QR Code'}</span>
                </button>

                {waStatus?.isConnected && (
                  <button
                    type="button"
                    onClick={handleUnlinkWhatsApp}
                    disabled={isUnlinkingWa}
                    className="px-3 py-1.5 rounded-xl text-xs font-semibold flex items-center gap-1.5 border border-rose-500/30 bg-rose-500/10 text-rose-400 hover:bg-rose-500/20 disabled:opacity-50 transition-colors cursor-pointer"
                    title="Unlink WhatsApp device"
                  >
                    {isUnlinkingWa ? (
                      <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <LogOut className="w-3.5 h-3.5" />
                    )}
                    <span>Unlink</span>
                  </button>
                )}

                <label className="flex items-center gap-1.5 cursor-pointer border-l border-[var(--spatial-border)] pl-3">
                  <span className="text-[11px] font-semibold text-[var(--spatial-text-muted)]">Enabled</span>
                  <input
                    type="checkbox"
                    checked={notifications.whatsapp_enabled}
                    onChange={(e) => handleToggleNotification('whatsapp_enabled', e.target.checked)}
                    className="w-4 h-4 text-emerald-500 rounded"
                  />
                </label>
              </div>
            </div>

            {/* Email Notifications */}
            <div className="p-3.5 rounded-xl border border-[var(--spatial-border)] bg-[var(--spatial-bg-card-subtle)] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex-1">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="font-bold text-[var(--spatial-text-title)] flex items-center gap-1.5">
                    <Mail className="w-4 h-4 text-sky-400" />
                    Email Notifications
                  </span>
                  <span
                    className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                      notifications.brevo_configured
                        ? 'bg-emerald-500/10 text-emerald-400'
                        : 'bg-amber-500/10 text-amber-400'
                    }`}
                  >
                    {notifications.brevo_configured ? 'Active' : 'Dev Simulator Mode'}
                  </span>
                </div>

                {!isEditingSenderEmail ? (
                  <div className="flex items-center gap-2 mt-1 flex-wrap">
                    <p className="text-[var(--spatial-text-muted)] text-[11px]">
                      Sender:{' '}
                      <span className="font-mono font-medium text-[var(--spatial-text-title)]">
                        {notifications.sender_email || notifications.brevo_sender || DEMO_SHOP.email}
                      </span>
                    </p>
                    {/* <button
                      type="button"
                      onClick={() => {
                        setSenderEmailInput(notifications.sender_email || notifications.brevo_sender || '');
                        setIsEditingSenderEmail(true);
                      }}
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-semibold text-sky-400 hover:text-sky-300 hover:bg-sky-500/10 transition-colors cursor-pointer"
                      title="Change sender email"
                    >
                      <Edit2 className="w-3 h-3" />
                      <span>Change Email</span>
                    </button> */}
                  </div>
                ) : (
                  <form onSubmit={handleSaveSenderEmail} className="mt-2 flex flex-wrap items-center gap-2">
                    <div className="relative">
                      <Mail className="w-3.5 h-3.5 text-[var(--spatial-text-muted)] absolute left-2.5 top-1/2 -translate-y-1/2" />
                      <input
                        type="email"
                        required
                        value={senderEmailInput}
                        onChange={(e) => setSenderEmailInput(e.target.value)}
                        placeholder="e.g. notifications@yourdomain.com"
                        className="pl-8 pr-3 py-1 text-xs bg-[var(--spatial-card-subtle)] border border-[var(--spatial-border)] rounded-lg text-[var(--spatial-text-title)] focus:outline-none focus:ring-1 focus:ring-sky-500 w-64 font-mono"
                        autoFocus
                      />
                    </div>
                    <button
                      type="submit"
                      disabled={isSavingSenderEmail}
                      className="px-3 py-1 bg-sky-500 hover:bg-sky-600 disabled:opacity-50 text-white text-xs font-semibold rounded-lg flex items-center gap-1 transition-colors cursor-pointer"
                    >
                      {isSavingSenderEmail ? (
                        <RefreshCw className="w-3 h-3 animate-spin" />
                      ) : (
                        <Check className="w-3 h-3" />
                      )}
                      <span>Save</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setIsEditingSenderEmail(false)}
                      className="px-2.5 py-1 text-xs text-[var(--spatial-text-muted)] hover:text-[var(--spatial-text-body)] rounded-lg hover:bg-slate-500/10 transition-colors cursor-pointer"
                    >
                      Cancel
                    </button>
                  </form>
                )}
              </div>

              <div className="flex items-center gap-2 sm:gap-3 flex-wrap self-start sm:self-center">
                <button
                  type="button"
                  onClick={handleSendTestEmail}
                  disabled={isSendingTestEmail}
                  className="px-3 py-1.5 rounded-xl text-xs font-semibold flex items-center gap-1.5 bg-sky-500/15 text-sky-400 border border-sky-400/30 hover:bg-sky-500/25 disabled:opacity-50 transition-colors cursor-pointer"
                  title="Send diagnostic test email"
                >
                  {isSendingTestEmail ? (
                    <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Send className="w-3.5 h-3.5" />
                  )}
                  <span>{isSendingTestEmail ? 'Sending...' : 'Send Test Email'}</span>
                </button>

                <label className="flex items-center gap-1.5 cursor-pointer border-l border-[var(--spatial-border)] pl-3">
                  <span className="text-[11px] font-semibold text-[var(--spatial-text-muted)]">Enabled</span>
                  <input
                    type="checkbox"
                    checked={notifications.email_enabled}
                    onChange={(e) => handleToggleNotification('email_enabled', e.target.checked)}
                    className="w-4 h-4 text-sky-500 rounded"
                  />
                </label>
              </div>
            </div>
          </div>
        </Card>
        </div>
      )}

      {/* ==================================================================== */}
      {/* TAB 4B: GOOGLE BUSINESS PROFILE — AI REVIEW AUTO-REPLY               */}
      {/* ==================================================================== */}
      {isAdminLike && activeTab === 'google-reviews' && (
        <div key="google-reviews" className="spatial-tab-pane">
          <React.Suspense fallback={<p role="status">Loading settings...</p>}>
            <GoogleBusinessProfileTab />
          </React.Suspense>
        </div>
      )}

      {/* ==================================================================== */}
      {/* TAB 5: DATABASE BACKUPS & DISASTER RECOVERY (HIDDEN FOR NOW)         */}
      {/* ==================================================================== */}
      {SHOW_BACKUP_SECTION && activeTab === 'backups' && isDeveloper && (
        <div key="backups" className="spatial-tab-pane">
          <React.Suspense fallback={<p role="status">Loading settings...</p>}>
            <BackupManagementTab />
          </React.Suspense>
        </div>
      )}

      {/* ==================================================================== */}
      {/* MODAL: ADD NEW SHOP STAFF ACCOUNT                                    */}
      {/* ==================================================================== */}
      <Modal
        isOpen={isAddUserOpen}
        onClose={() => {
          setIsAddUserOpen(false);
          setShowNewUserPassword(false);
        }}
        title="Add Shop Staff / Technician Account"
        subtitle="Create login account for an employee or technician"
      >
        <form onSubmit={handleCreateUser} className="space-y-4">
          <div>
            <label className="block text-xs font-bold text-[var(--spatial-text-title)] uppercase mb-1">
              Full Name *
            </label>
            <input
              type="text"
              required
              placeholder="e.g. Rachel Green"
              value={newUserName}
              onChange={(e) => setNewUserName(e.target.value)}
              className="w-full px-3 py-2 spatial-input rounded-xl text-xs"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-bold text-[var(--spatial-text-title)] uppercase mb-1">
                Email Address (Login) *
              </label>
              <input
                type="email"
                required
                placeholder="rachel@demo.com"
                value={newUserEmail}
                onChange={(e) => setNewUserEmail(e.target.value)}
                className="w-full px-3 py-2 spatial-input rounded-xl text-xs font-mono"
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-[var(--spatial-text-title)] uppercase mb-1">
                Phone Number
              </label>
              <input
                type="tel"
                placeholder="e.g. 9876543210"
                value={newUserPhone}
                onChange={(e) => setNewUserPhone(e.target.value)}
                className="w-full px-3 py-2 spatial-input rounded-xl text-xs font-mono"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-bold text-[var(--spatial-text-title)] uppercase mb-1">
              Initial Password *
            </label>
            <div className="relative">
              <input
                type={showNewUserPassword ? 'text' : 'password'}
                required
                minLength={6}
                placeholder="••••••••"
                value={newUserPassword}
                onChange={(e) => setNewUserPassword(e.target.value)}
                className="w-full px-3 pr-10 py-2 spatial-input rounded-xl text-xs font-mono"
              />
              <button
                type="button"
                onClick={() => setShowNewUserPassword((prev) => !prev)}
                className="absolute inset-y-0 right-0 pr-3 flex items-center text-[var(--spatial-text-muted)] hover:text-[var(--spatial-text-title)] transition-colors cursor-pointer"
                tabIndex={-1}
                title={showNewUserPassword ? 'Hide password' : 'Show password'}
              >
                {showNewUserPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
          </div>

          <div>
            <label className="block text-xs font-bold text-[var(--spatial-text-title)] uppercase mb-1">
              Role Permission *
            </label>
            <SpatialSelect
              value={newUserRole}
              onChange={setNewUserRole}
              options={[
                { value: 'technician', label: 'Technician (Diagnosis, Parts, Repairs, QC Testing)' },
                { value: 'staff', label: 'Staff / Reception (Customer Check-in, Job Sheets, Pickup, Payments)' },
                ...(isDeveloper ? [{ value: 'developer', label: 'Developer (Full System Access)' }] : []),
                { value: 'admin', label: 'Admin / Shop Owner (Full System Access)' },
              ]}
            />
          </div>

          <div className="flex items-center justify-end gap-2 pt-3 border-t border-[var(--spatial-border)]">
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                setIsAddUserOpen(false);
                setShowNewUserPassword(false);
              }}
            >
              Cancel
            </Button>
            <Button type="submit" size="sm" loading={isSaving}>
              Create Account
            </Button>
          </div>
        </form>
      </Modal>

      {/* WhatsApp Linked Device Modal */}
      <WhatsAppQrModal
        isOpen={showWaModal}
        onClose={() => {
          setShowWaModal(false);
          fetchWaStatus();
        }}
        onConnected={(waUser) => {
          setWaStatus({ isConnected: true, user: waUser });
          setShowWaModal(false);
          toast.success(`WhatsApp linked as +${waUser?.phone || 'your number'}!`);
        }}
      />
    </div>
  );
};
