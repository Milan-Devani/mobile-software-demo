import React, { useState, useEffect, useRef } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import * as z from 'zod';
import {
  ArrowLeft,
  ShieldAlert,
  FileCheck,
} from 'lucide-react';
import toast from 'react-hot-toast';
import { customerService } from '../../services/customerService';
import { DateOfBirthField, isValidDateOfBirth, DATE_OF_BIRTH_ERROR } from '../../components/customers/DateOfBirthField';
import { jobService } from '../../services/jobService';
import { CustomerIntakeQr } from '../../components/jobs/CustomerIntakeQr';
import { authService } from '../../services/authService';
import { Card, FormSkeleton } from '../../components/common/Card';
import { Button, SubmitForm } from '../../components/common/Button';
import { Modal } from '../../components/common/Modal';
import { SpatialSelect } from '../../components/common/SpatialSelect';
import { INWARD_CHECKLIST_CONFIG, getDefaultChecklist } from '../../utils/checklistConstants';
import { PHONE_NUMBER_LENGTH, numberInputProps, sanitizePhoneNumber } from '../../utils/numberInput';

const ACCESSORIES_OPTIONS = [
  'SIM Card',
  'Original Charger',
  'Cable',
  'Protective Case',
];

const IMEI_EDITING_KEYS = new Set([
  'Backspace',
  'Delete',
  'Tab',
  'Enter',
  'Escape',
  'ArrowLeft',
  'ArrowRight',
  'ArrowUp',
  'ArrowDown',
  'Home',
  'End',
]);

const jobSchema = z.object({
  customer_id: z.string().min(1, 'Please select or create a customer'),
  priority: z.enum(['LOW', 'NORMAL', 'HIGH', 'URGENT']).default('NORMAL'),
  service_type: z.string().default('Pending'),
  assigned_technician_id: z.string().optional(),
  customer_complaint: z.string().min(5, 'Please enter the customer complaint / issue (at least 5 characters)'),

  // Device fields
  device_brand: z.string().min(1, 'Brand is required (e.g. Apple, Samsung, Xiaomi)'),
  device_model: z.string().min(1, 'Model is required (e.g. Redmi Note 10S, iPhone 14 Pro)'),
  device_color: z.string().optional(),
  device_storage: z.string().optional(),
  device_imei: z.string().trim().optional().refine(
    (value) => !value || /^\d{15}$/.test(value),
    'IMEI must be exactly 15 digits'
  ),
  device_serial: z.string().optional(),
  device_passcode: z.string().optional(),
  device_os: z.string().default('Android'),
  device_invoice_date: z.string().optional(),
  device_invoice_number: z.string().optional(),
  device_expiry_date: z.string().optional(),
  device_cosmetic: z.string().default('Wear And Tear'),

  // Condition
  screen_condition: z.string().default('Intact / No cracks'),
  body_condition: z.string().default('Good / Minor wear'),
  charging_port_condition: z.string().default('Functional'),
  water_damage: z.boolean().default(false),
  scratches: z.string().default('Minor scratches'),
  cracks: z.string().default('None'),
  condition_notes: z.string().optional(),
});

export const JobCreate = ({ intake = null }) => {
  const [searchParams] = useSearchParams();
  const isPublicIntake = Boolean(intake);
  const preselectedCustomerId = isPublicIntake ? null : searchParams.get('customer_id');
  const navigate = useNavigate();

  const [customers, setCustomers] = useState([]);
  const [technicians, setTechnicians] = useState([]);
  const [loadingInit, setLoadingInit] = useState(true);
  const [selectedAccessories, setSelectedAccessories] = useState([]);
  const [isSubmitting, setIsSubmitting] = useState(false);

  // Quick New Customer Modal
  const [isNewCustModalOpen, setIsNewCustModalOpen] = useState(false);
  const [newCustName, setNewCustName] = useState('');
  const [newCustPhone, setNewCustPhone] = useState('');
  const [newCustEmail, setNewCustEmail] = useState('');
  const [newCustWhatsapp, setNewCustWhatsapp] = useState('');
  const [newCustSameAsPhone, setNewCustSameAsPhone] = useState(true);
  const [newCustHasAltPhone, setNewCustHasAltPhone] = useState(false);
  const [newCustAltPhone, setNewCustAltPhone] = useState('');
  const [newCustAltWhatsapp, setNewCustAltWhatsapp] = useState('');
  const [newCustUserType, setNewCustUserType] = useState('End User');
  const [newCustAddress, setNewCustAddress] = useState('');
  const [newCustCity, setNewCustCity] = useState('');
  const [newCustState, setNewCustState] = useState('');
  const [newCustPostalCode, setNewCustPostalCode] = useState('');
  const [newCustDob, setNewCustDob] = useState('');
  const [newCustNotes, setNewCustNotes] = useState('');
  const [custErrors, setCustErrors] = useState({});
  const [phoneSearch, setPhoneSearch] = useState(null);
  const [searchAttempt, setSearchAttempt] = useState(0);
  const customerEmailRef = useRef(null);
  const canSearchPhone = /^\d{3,10}$/.test(newCustPhone);
  const staffPhoneResult = phoneSearch?.phone === newCustPhone ? phoneSearch : null;
  const matchedCustomers = isPublicIntake
    ? (canSearchPhone ? customers.filter(c => [c.phone, c.whatsapp_number, c.alternate_phone, c.alternate_whatsapp]
      .some(phone => phone?.includes(newCustPhone))) : [])
    : staffPhoneResult?.matches || [];
  const [isMatchDropdownOpen, setIsMatchDropdownOpen] = useState(false);
  const phoneLookupRef = useRef(null);
  const [imeiAlphabetWarn, setImeiAlphabetWarn] = useState(false);
  const imeiWarnTimerRef = useRef(null);

  useEffect(() => {
    return () => {
      if (imeiWarnTimerRef.current) clearTimeout(imeiWarnTimerRef.current);
    };
  }, []);

  const triggerImeiAlphabetWarning = () => {
    setImeiAlphabetWarn(true);
    if (imeiWarnTimerRef.current) clearTimeout(imeiWarnTimerRef.current);
    imeiWarnTimerRef.current = setTimeout(() => {
      setImeiAlphabetWarn(false);
      imeiWarnTimerRef.current = null;
    }, 2500);
  };

  useEffect(() => {
    const handleClickOutside = (e) => {
      if (phoneLookupRef.current && !phoneLookupRef.current.contains(e.target)) {
        setIsMatchDropdownOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  useEffect(() => {
    if (isPublicIntake || !canSearchPhone) return;
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const result = await customerService.getCustomers({ phoneMatch: newCustPhone }, controller.signal);
        if (!controller.signal.aborted) setPhoneSearch({ phone: newCustPhone, matches: result.customers });
      } catch {
        if (!controller.signal.aborted) setPhoneSearch({ phone: newCustPhone, error: true });
      }
    }, 200);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [isPublicIntake, canSearchPhone, newCustPhone, searchAttempt]);

  const handleSelectMatchedCustomer = (c) => {
    setIsMatchDropdownOpen(false);
    setNewCustName(c.full_name || '');
    const digits = String(c.phone || '').replace(/\D/g, '').replace(/^91(?=\d{10}$)/, '');
    setNewCustPhone(digits.length === PHONE_NUMBER_LENGTH ? digits : c.phone || '');
    setNewCustEmail(c.email || '');
    setNewCustWhatsapp(c.whatsapp_number || '');
    setNewCustSameAsPhone(!c.whatsapp_number || c.whatsapp_number === c.phone);
    setNewCustHasAltPhone(!!(c.alternate_phone || c.alternate_whatsapp));
    setNewCustAltPhone(c.alternate_phone || '');
    setNewCustAltWhatsapp(c.alternate_whatsapp || '');
    setNewCustAddress(c.address || '');
    setNewCustCity(c.city || '');
    setNewCustState(c.state || '');
    setNewCustPostalCode(c.postal_code || '');
    setNewCustDob(c.date_of_birth || '');
    setNewCustNotes(c.notes || '');
    if (!isPublicIntake) setCustomers(current => [c, ...current.filter(customer => customer.id !== c.id)]);

    // Also select this customer in the main form
    setCustErrors({});
    setValue('customer_id', c.id, { shouldValidate: true });
    toast.success(`Customer "${c.full_name}" details auto-filled!`);
  };

  const {
    register,
    handleSubmit,
    setValue,
    watch,
    trigger,
    formState: { errors },
  } = useForm({
    resolver: zodResolver(jobSchema),
    mode: 'onTouched',
    defaultValues: {
      customer_id: preselectedCustomerId || '',
      priority: 'NORMAL',
      service_type: 'Pending',
      assigned_technician_id: '',
      customer_complaint: '',
      device_brand: 'Apple',
      device_model: '',
      device_color: '',
      device_storage: '',
      device_imei: '',
      device_serial: '',
      device_passcode: '',
      device_os: 'iOS',
      device_invoice_date: '',
      device_invoice_number: '',
      device_expiry_date: '',
      device_cosmetic: 'Wear And Tear',
      screen_condition: 'Intact / No cracks',
      body_condition: 'Good / Minor wear',
      charging_port_condition: 'Functional',
      water_damage: false,
      scratches: 'Minor scratches',
      cracks: 'None',
      condition_notes: '',
    },
  });

  useEffect(() => {
    if (isPublicIntake) {
      setLoadingInit(false);
      return;
    }
    const loadInitData = async () => {
      try {
        setLoadingInit(true);
        const [selected, usersRes] = await Promise.all([
          preselectedCustomerId ? customerService.getCustomerById(preselectedCustomerId) : null,
          authService.getUsers().catch(() => []),
        ]);
        if (selected?.customer) setCustomers([selected.customer]);
        if (usersRes) {
          setTechnicians(usersRes.filter((u) => u.role_id === 'technician' || u.role_id === 'admin'));
        }
        if (preselectedCustomerId) {
          setValue('customer_id', preselectedCustomerId);
        }
      } catch (err) {
        toast.error('Failed to load initial data');
      } finally {
        setLoadingInit(false);
      }
    };
    loadInitData();
  }, [isPublicIntake, preselectedCustomerId, setValue]);

  const verifiedCustomers = intake?.verifiedCustomers;
  const verifiedPhone = intake?.verifiedPhone;
  useEffect(() => {
    if (!isPublicIntake || !verifiedCustomers) return;
    setCustomers(verifiedCustomers);
    setValue('customer_id', '');
    if (verifiedCustomers.length) {
      setNewCustPhone(verifiedPhone || verifiedCustomers[0].phone || '');
      setNewCustEmail(verifiedCustomers[0].email || '');
      setIsMatchDropdownOpen(true);
    }
  }, [isPublicIntake, verifiedCustomers, verifiedPhone, setValue]);

  const [checklist, setChecklist] = useState(getDefaultChecklist());
  const [isCustomStorage, setIsCustomStorage] = useState(false);
  const watchedImei = watch('device_imei') || '';
  const imeiRegister = register('device_imei');

  // Auto-select Operating System based on selected brand (Apple -> iOS, others -> Android)
  const watchedBrand = watch('device_brand');
  useEffect(() => {
    if (watchedBrand) {
      if (watchedBrand.trim().toLowerCase() === 'apple') {
        setValue('device_os', 'iOS', { shouldValidate: true });
      } else {
        setValue('device_os', 'Android', { shouldValidate: true });
        setIsCustomStorage(false);
      }
    }
  }, [watchedBrand, setValue]);

  const handleChecklistToggle = (key, val) => {
    if (key === 'powers_on' && val === 'No') {
      const allNegative = {};
      INWARD_CHECKLIST_CONFIG.forEach((item) => {
        allNegative[item.key] = item.type === 'working' ? 'No' : 'Yes';
      });
      setChecklist(allNegative);
      return;
    }
    setChecklist((prev) => ({ ...prev, [key]: val }));
  };

  const handleMarkAllFunctional = () => {
    setChecklist(getDefaultChecklist());
    toast.success('Checklist reset to all-functional defaults');
  };

  const toggleAccessory = (acc) => {
    setSelectedAccessories((prev) =>
      prev.includes(acc) ? prev.filter((item) => item !== acc) : [...prev, acc]
    );
  };

  const handleQuickCustomerCreate = async (e) => {
    e.preventDefault();
    const nextErrors = {};
    if (!newCustName.trim()) {
      nextErrors.full_name = 'Full name is required';
    }
    if (newCustPhone.length !== PHONE_NUMBER_LENGTH) {
      nextErrors.phone = `Primary phone must be ${PHONE_NUMBER_LENGTH} digits`;
    }
    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!newCustEmail.trim()) {
      nextErrors.email = 'Email address (Mail ID) is required';
    } else if (!emailRegex.test(newCustEmail.trim())) {
      nextErrors.email = 'Please enter a valid email address';
    }
    if (!newCustSameAsPhone && newCustWhatsapp.length !== PHONE_NUMBER_LENGTH) {
      nextErrors.whatsapp = `WhatsApp number must be ${PHONE_NUMBER_LENGTH} digits`;
    }
    if (!isValidDateOfBirth(newCustDob)) {
      nextErrors.date_of_birth = DATE_OF_BIRTH_ERROR;
    }

    if (Object.keys(nextErrors).length > 0) {
      setCustErrors(nextErrors);
      const firstKey = Object.keys(nextErrors)[0];
      toast.error(nextErrors[firstKey]);
      const target = document.querySelector(`[data-cust-error-field="${firstKey}"]`);
      if (target) {
        target.scrollIntoView({ behavior: 'smooth', block: 'center' });
        const focusable = target.querySelector('input');
        if (focusable && typeof focusable.focus === 'function') {
          focusable.focus({ preventScroll: true });
        }
      }
      return;
    }

    setCustErrors({});
    try {
      const customerData = {
        full_name: newCustName.trim(),
        phone: newCustPhone.trim(),
        email: newCustEmail.trim(),
        whatsapp_number: newCustSameAsPhone ? newCustPhone.trim() : (newCustWhatsapp.trim() || newCustPhone.trim()),
        alternate_phone: newCustHasAltPhone ? newCustAltPhone.trim() : '',
        alternate_whatsapp: newCustHasAltPhone ? newCustAltWhatsapp.trim() : '',
        gender: 'male',
        user_type: newCustUserType,
        address: newCustAddress,
        city: newCustCity,
        state: newCustState,
        postal_code: newCustPostalCode,
        notes: newCustNotes,
        date_of_birth: newCustDob || null,
      };
      const created = isPublicIntake
        ? { ...customerData, id: `intake-draft-${customers.length}`, customer_code: 'New customer' }
        : await customerService.createCustomer(customerData);
      toast.success(`Customer "${created.full_name}" ${isPublicIntake ? 'selected' : 'registered'}!`);
      setCustomers((prev) => [created, ...prev]);
      setValue('customer_id', created.id, { shouldValidate: true });
      setIsNewCustModalOpen(false);
      // Reset form fields
      setNewCustName('');
      setNewCustPhone('');
      setNewCustEmail('');
      setNewCustWhatsapp('');
      setNewCustSameAsPhone(true);
      setNewCustHasAltPhone(false);
      setNewCustAltPhone('');
      setNewCustAltWhatsapp('');
      setNewCustUserType('End User');
      setNewCustAddress('');
      setNewCustCity('');
      setNewCustState('');
      setNewCustPostalCode('');
      setNewCustDob('');
      setNewCustNotes('');
      setCustErrors({});
    } catch (err) {
      toast.error(err.message || 'Failed to create customer');
    }
  };

  const onInvalid = (formErrors) => {
    const orderedFields = [
      'customer_id',
      'device_brand',
      'device_model',
      'device_imei',
      'customer_complaint',
    ];
    const firstKey = orderedFields.find((k) => formErrors[k]) || Object.keys(formErrors)[0];
    const firstMsg = formErrors[firstKey]?.message || 'Please fix the highlighted fields.';
    const errorCount = Object.keys(formErrors).length;
    toast.error(
      errorCount > 1 ? `${firstMsg} (${errorCount} fields need attention)` : firstMsg
    );
    if (firstKey) {
      const target = document.querySelector(`[data-error-field="${firstKey}"]`);
      if (target) {
        target.scrollIntoView({ behavior: 'smooth', block: 'center' });
        const focusable = target.querySelector('input:not([type="hidden"]), textarea, button');
        if (focusable && typeof focusable.focus === 'function') {
          setTimeout(() => focusable.focus({ preventScroll: true }), 250);
        }
      }
    }
  };

  const onSubmit = async (data) => {
    try {
      setIsSubmitting(true);

      const payload = {
        customer_id: data.customer_id,
        assigned_technician_id: data.assigned_technician_id || null,
        priority: data.priority,
        service_type: data.service_type || 'Pending',
        customer_complaint: data.customer_complaint,
        device_data: {
          brand: data.device_brand,
          model: data.device_model,
          color: data.device_color,
          storage_capacity: data.device_storage,
          imei: data.device_imei,
          serial_number: data.device_serial,
          passcode: data.device_passcode,
          operating_system: data.device_os,
          invoice_date: data.device_invoice_date,
          invoice_number: data.device_invoice_number,
          expiry_date: data.device_expiry_date,
          cosmetic_condition: data.device_cosmetic,
        },
        device_condition: {
          ...checklist,
          checklist,
          powers_on: checklist.powers_on === 'Yes',
          power_button: checklist.power_button === 'Yes' ? 'Working' : 'Faulty',
          volume_buttons: checklist.volume_buttons === 'Yes' ? 'Working' : 'Faulty',
          screen: checklist.screen === 'Yes' ? 'Working' : 'Broken',
          touch: checklist.touch === 'Yes' ? 'Working' : 'Faulty',
          speaker: checklist.speaker === 'Yes' ? 'Working' : 'Faulty',
          charging_port: checklist.charging_port === 'Yes' ? 'Working' : 'Faulty',
          headphone_jack: checklist.headphone_jack === 'Yes' ? 'Working' : 'Faulty',
          back_glass: checklist.back_glass === 'Yes' ? 'Cracked' : 'Intact',
          dents: checklist.dents === 'Yes',
          screw_missing: checklist.screw_missing === 'Yes',
          sim_tray_missing: checklist.sim_tray_missing === 'Yes',
          water_damage: data.water_damage || false,
          notes: data.condition_notes || '',
        },
        accessories_received: selectedAccessories,
      };

      if (isPublicIntake) {
        const customer = customers.find(item => item.id === data.customer_id);
        if (!customer) throw new Error('Please select or register a customer first.');
        await intake.onSubmit(payload, customer);
        return;
      }
      const createdJob = await jobService.createJob(payload);
      toast.success(`Service Order #${createdJob.job_number} created successfully!`);
      navigate(`/jobs/${createdJob.id}`);
    } catch (err) {
      toast.error(err.message || 'Failed to create Service Order');
    } finally {
      setIsSubmitting(false);
    }
  };

  if (loadingInit) {
    return <FormSkeleton fields={6} />;
  }

  return (
    <div className="space-y-6 w-full">
      {/* Top Header */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-3">
          <button
            onClick={() => isPublicIntake ? intake.onCancel() : navigate('/jobs')}
            className="p-2 text-[var(--spatial-text-muted)] hover:text-[var(--spatial-text-title)] hover:bg-[var(--spatial-bg-card-subtle)] rounded-xl transition-all border border-[var(--spatial-border)] active:scale-95"
            title={isPublicIntake ? 'Start a new repair sheet' : 'Back to jobs'}
          >
            <ArrowLeft className="w-4 h-4" />
          </button>
          <div>
            <h2 className="text-2xl font-semibold text-[var(--spatial-text-title)] tracking-tight">Create Repair Job Sheet</h2>
            <p className="text-xs text-[var(--spatial-text-muted)] mt-0.5">
              Record intake details, device diagnostics, condition, and customer issue
            </p>
          </div>
        </div>
        {!isPublicIntake && <CustomerIntakeQr />}
      </div>

      <SubmitForm noValidate onSubmit={handleSubmit(onSubmit, onInvalid)} className="space-y-6">
        {/* Section 1: Customer Selection */}
        <Card
          title="1. Customer Information"
          subtitle="Select existing customer or register a new one"
          className="relative z-30"
          hover={false}
        >
          <div className="space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center gap-3">
              <div className="flex-1 min-w-0 space-y-4">
                {/* Search / Select Existing */}
                {/* <div data-error-field="customer_id">
                  <label className={`block text-xs font-semibold uppercase tracking-wider mb-1 ${
                    errors.customer_id ? 'text-rose-500 dark:text-rose-400' : 'text-[var(--spatial-text-title)]'
                  }`}>
                    Select Existing Customer
                  </label>
                  <SpatialSelect
                    options={customers.map((c) => ({
                      value: c.id,
                      label: c.full_name,
                      subtitle: c.phone,
                      badge: c.customer_code || 'CUST',
                    }))}
                    value={watch('customer_id')}
                    onChange={(val) => setValue('customer_id', val, { shouldValidate: true })}
                    placeholder="-- Select Customer or Search by Name / Phone --"
                    searchable
                    searchPlaceholder="Search customer by name, phone, code..."
                    error={errors.customer_id?.message}
                  />
                  <input type="hidden" {...register('customer_id')} />
                </div> */}

                {/* Create New Inline */}
                <div className="p-4 sm:p-5 bg-[var(--spatial-bg-card-subtle)] border border-[var(--spatial-border)] rounded-2xl space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="text-xs font-bold text-[var(--spatial-text-title)] uppercase tracking-wider">
                      Register New Customer
                    </h3>
                    <span className="text-[11px] text-[var(--spatial-text-muted)]">
                      Fields marked * are required
                    </span>
                  </div>

                  {/* Row 1: Primary Contact (3 fields per row on desktop, responsive stack on smaller screens) */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-4 items-start">
                    <div data-cust-error-field="full_name">
                      <label className={`block text-xs font-semibold uppercase tracking-wider mb-1 ${
                        custErrors.full_name ? 'text-rose-500 dark:text-rose-400' : 'text-[var(--spatial-text-title)]'
                      }`}>
                        Full Name *
                      </label>
                      <input
                        type="text"
                        placeholder="e.g. Rahul Sharma"
                        value={newCustName}
                        onChange={(e) => {
                          setNewCustName(e.target.value);
                          if (custErrors.full_name) setCustErrors((prev) => ({ ...prev, full_name: '' }));
                        }}
                        className={`w-full px-3 py-2 spatial-input rounded-xl text-xs ${
                          custErrors.full_name ? '!border-rose-500 !ring-2 !ring-rose-500/25' : ''
                        }`}
                      />
                      {custErrors.full_name && (
                        <p className="text-[11px] text-rose-500 mt-1">{custErrors.full_name}</p>
                      )}
                    </div>

                    <div className="relative" ref={phoneLookupRef} data-cust-error-field="phone">
                      <label className={`block text-xs font-semibold uppercase tracking-wider mb-1 ${
                        custErrors.phone ? 'text-rose-500 dark:text-rose-400' : 'text-[var(--spatial-text-title)]'
                      }`}>
                        Primary Phone *
                      </label>
                      <input
                        type="tel"
                        inputMode="numeric"
                        maxLength={PHONE_NUMBER_LENGTH}
                        placeholder="e.g. 9876543210"
                        value={newCustPhone}
                        onFocus={() => {
                          const selectedId = watch('customer_id');
                          if (
                            newCustPhone.length >= 3 &&
                            !matchedCustomers.some((mc) => mc.id === selectedId)
                          ) {
                            setIsMatchDropdownOpen(true);
                          }
                        }}
                        onKeyDown={(e) => {
                          if (e.key === 'Escape') {
                            setIsMatchDropdownOpen(false);
                          }
                        }}
                        onChange={(e) => {
                          const phone = sanitizePhoneNumber(e.target.value);
                          setNewCustPhone(phone);
                          setValue('customer_id', '');
                          if (isPublicIntake) {
                            intake.onContactChange(phone, newCustEmail);
                          }
                          if (newCustSameAsPhone) setNewCustWhatsapp(phone);
                          setIsMatchDropdownOpen(phone.length >= 3);
                          if (custErrors.phone) setCustErrors((prev) => ({ ...prev, phone: '' }));
                        }}
                        className={`w-full px-3 py-2 spatial-input rounded-xl text-xs font-mono ${
                          custErrors.phone ? '!border-rose-500 !ring-2 !ring-rose-500/25' : ''
                        }`}
                      />
                      {custErrors.phone && (
                        <p className="text-[11px] text-rose-500 mt-1">{custErrors.phone}</p>
                      )}
                      {isPublicIntake && intake.renderCustomerLookup(newCustPhone, newCustEmail, () => customerEmailRef.current?.focus(), watch('customer_id'))}
                      {!isPublicIntake && (staffPhoneResult?.error || staffPhoneResult?.retrying) && (
                        <p role="status" className="mt-1 text-xs text-[var(--spatial-text-muted)]">
                          {staffPhoneResult.error && 'Customer search failed. '}
                          <Button
                            variant="unstyled"
                            className="inline-flex items-center gap-1 underline"
                            loading={staffPhoneResult.retrying}
                            loadingText="Searching…"
                            onClick={() => {
                              setPhoneSearch({ phone: newCustPhone, retrying: true });
                              setSearchAttempt(n => n + 1);
                            }}
                          >
                            Try again
                          </Button>
                        </p>
                      )}
                      {isMatchDropdownOpen && matchedCustomers.length > 0 && (
                        <div className="absolute left-0 right-0 sm:min-w-[260px] top-full mt-1 bg-[#1c1c1e] text-white border border-gray-700 rounded-xl shadow-2xl z-50 max-h-48 overflow-y-auto">
                          <div className="p-2 text-[10px] font-semibold text-gray-400 border-b border-gray-700">
                            Existing customers found matching "{newCustPhone}":
                          </div>
                          {matchedCustomers.map((mc) => (
                            <button
                              type="button"
                              key={mc.id}
                              onClick={() => handleSelectMatchedCustomer(mc)}
                              className="w-full text-left px-3 py-2 hover:bg-gray-800 flex items-center justify-between gap-2 text-xs border-b border-gray-800 last:border-0 transition-all cursor-pointer"
                            >
                              <div className="min-w-0 truncate">
                                <span className="font-semibold text-white">{mc.full_name}</span>
                                <span className="text-[10px] text-gray-400 ml-2 font-mono">{mc.phone}</span>
                              </div>
                              <span className="text-[10px] text-blue-400 font-medium shrink-0">Click to fill</span>
                            </button>
                          ))}
                        </div>
                      )}
                    </div>

                    <div className="sm:col-span-2 md:col-span-1" data-cust-error-field="email">
                      <label className={`block text-xs font-semibold uppercase tracking-wider mb-1 ${
                        custErrors.email ? 'text-rose-500 dark:text-rose-400' : 'text-[var(--spatial-text-title)]'
                      }`}>
                        Email Address (Mail ID) *
                      </label>
                      <input
                        type="email"
                        ref={customerEmailRef}
                        placeholder="e.g. customer@example.com"
                        value={newCustEmail}
                        onChange={(e) => {
                          setNewCustEmail(e.target.value);
                          if (isPublicIntake) intake.onContactChange(newCustPhone, e.target.value);
                          if (custErrors.email) setCustErrors((prev) => ({ ...prev, email: '' }));
                        }}
                        className={`w-full px-3 py-2 spatial-input rounded-xl text-xs ${
                          custErrors.email ? '!border-rose-500 !ring-2 !ring-rose-500/25' : ''
                        }`}
                      />
                      {custErrors.email && (
                        <p className="text-[11px] text-rose-500 mt-1">{custErrors.email}</p>
                      )}
                    </div>
                  </div>

                  {/* Phone & WhatsApp Checkboxes */}
                  <div className="flex flex-col sm:flex-row sm:flex-wrap sm:items-center gap-3 sm:gap-6 pt-0.5">
                    <label className="flex items-center gap-2 cursor-pointer text-xs text-[var(--spatial-text-title)] font-medium select-none">
                      <input
                        type="checkbox"
                        checked={newCustSameAsPhone}
                        onChange={(e) => {
                          const checked = e.target.checked;
                          setNewCustSameAsPhone(checked);
                          if (checked) setNewCustWhatsapp(newCustPhone);
                        }}
                        className="w-4 h-4 text-[#0071e3] rounded accent-[#0071e3] cursor-pointer"
                      />
                      <span>WhatsApp number is same as Phone</span>
                    </label>
                    <label className="flex items-center gap-2 cursor-pointer text-xs text-[var(--spatial-text-title)] font-medium select-none">
                      <input
                        type="checkbox"
                        checked={newCustHasAltPhone}
                        onChange={(e) => {
                          const checked = e.target.checked;
                          setNewCustHasAltPhone(checked);
                          if (!checked) {
                            setNewCustAltPhone('');
                            setNewCustAltWhatsapp('');
                          }
                        }}
                        className="w-4 h-4 text-[#0071e3] rounded accent-[#0071e3] cursor-pointer"
                      />
                      <span>Add Alternate Phone Number (In-Repair Contact)</span>
                    </label>
                  </div>

                  {/* Conditional WhatsApp & Alternate Numbers (up to 3 fields per row) */}
                  {(!newCustSameAsPhone || newCustHasAltPhone) && (
                    <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-4 p-3.5 rounded-xl border border-emerald-500/25 bg-[var(--spatial-bg-card)]/60 items-start">
                      {!newCustSameAsPhone && (
                        <div data-cust-error-field="whatsapp">
                          <label className={`block text-xs font-semibold uppercase tracking-wider mb-1 ${
                            custErrors.whatsapp ? 'text-rose-500 dark:text-rose-400' : 'text-[var(--spatial-text-title)]'
                          }`}>
                            WhatsApp Number *
                          </label>
                          <input
                            type="tel"
                            inputMode="numeric"
                            maxLength={PHONE_NUMBER_LENGTH}
                            placeholder="e.g. 9876543210"
                            value={newCustWhatsapp}
                            onChange={(e) => {
                              setNewCustWhatsapp(sanitizePhoneNumber(e.target.value));
                              if (custErrors.whatsapp) setCustErrors((prev) => ({ ...prev, whatsapp: '' }));
                            }}
                            className={`w-full px-3 py-2 spatial-input rounded-xl text-xs font-mono ${
                              custErrors.whatsapp ? '!border-rose-500 !ring-2 !ring-rose-500/25' : ''
                            }`}
                          />
                          {custErrors.whatsapp && (
                            <p className="text-[11px] text-rose-500 mt-1">{custErrors.whatsapp}</p>
                          )}
                        </div>
                      )}

                      {newCustHasAltPhone && (
                        <>
                          <div>
                            <label className="block text-xs font-semibold text-[var(--spatial-text-title)] uppercase tracking-wider mb-1">
                              Alternate Phone Number
                            </label>
                            <input
                              type="tel"
                              inputMode="numeric"
                              maxLength={PHONE_NUMBER_LENGTH}
                              placeholder="e.g. 9123456780"
                              value={newCustAltPhone}
                              onChange={(e) => {
                                const phone = sanitizePhoneNumber(e.target.value);
                                setNewCustAltPhone(phone);
                                if (!newCustAltWhatsapp) setNewCustAltWhatsapp(phone);
                              }}
                              className="w-full px-3 py-2 spatial-input rounded-xl text-xs font-mono"
                            />
                          </div>
                          <div>
                            <label className="block text-xs font-semibold text-emerald-600 dark:text-emerald-400 uppercase tracking-wider mb-1">
                              Alternate WhatsApp Number
                            </label>
                            <input
                              type="tel"
                              inputMode="numeric"
                              maxLength={PHONE_NUMBER_LENGTH}
                              placeholder="Active WP during repair"
                              value={newCustAltWhatsapp}
                              onChange={(e) => setNewCustAltWhatsapp(sanitizePhoneNumber(e.target.value))}
                              className="w-full px-3 py-2 spatial-input rounded-xl text-xs font-mono border-emerald-500/40 focus:border-emerald-500"
                            />
                          </div>
                        </>
                      )}
                    </div>
                  )}

                  {/* Row 2 & Row 3: Personal & Address Details (3-column responsive grid) */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-4 items-start">
                    <div data-cust-error-field="date_of_birth">
                      <DateOfBirthField
                        value={newCustDob}
                        onChange={(val) => {
                          setNewCustDob(val);
                          if (custErrors.date_of_birth) setCustErrors((prev) => ({ ...prev, date_of_birth: '' }));
                        }}
                        error={custErrors.date_of_birth}
                        labelClassName="block text-xs font-semibold text-[var(--spatial-text-title)] uppercase tracking-wider mb-1"
                      />
                    </div>

                    <div className="md:col-span-2">
                      <label className="block text-xs font-semibold text-[var(--spatial-text-title)] uppercase tracking-wider mb-1">
                        Address
                      </label>
                      <input
                        type="text"
                        placeholder="e.g. House / Street / Area"
                        value={newCustAddress}
                        onChange={(e) => setNewCustAddress(e.target.value)}
                        className="w-full px-3 py-2 spatial-input rounded-xl text-xs"
                      />
                    </div>

                    <div>
                      <label className="block text-xs font-semibold text-[var(--spatial-text-title)] uppercase tracking-wider mb-1">
                        City
                      </label>
                      <input
                        type="text"
                        placeholder="e.g. Surat"
                        value={newCustCity}
                        onChange={(e) => setNewCustCity(e.target.value)}
                        className="w-full px-3 py-2 spatial-input rounded-xl text-xs"
                      />
                    </div>

                    <div>
                      <label className="block text-xs font-semibold text-[var(--spatial-text-title)] uppercase tracking-wider mb-1">
                        State
                      </label>
                      <input
                        type="text"
                        placeholder="e.g. Gujarat"
                        value={newCustState}
                        onChange={(e) => setNewCustState(e.target.value)}
                        className="w-full px-3 py-2 spatial-input rounded-xl text-xs"
                      />
                    </div>

                    <div className="sm:col-span-2 md:col-span-1">
                      <label className="block text-xs font-semibold text-[var(--spatial-text-title)] uppercase tracking-wider mb-1">
                        Postal Code
                      </label>
                      <input
                        type="text"
                        placeholder="e.g. 395006"
                        value={newCustPostalCode}
                        onChange={(e) => setNewCustPostalCode(e.target.value)}
                        className="w-full px-3 py-2 spatial-input rounded-xl text-xs font-mono"
                      />
                    </div>

                    <div className="col-span-full">
                      <label className="block text-xs font-semibold text-[var(--spatial-text-title)] uppercase tracking-wider mb-1">
                        Internal Notes
                      </label>
                      <textarea
                        rows={2}
                        placeholder="Any special customer notes or preferences..."
                        value={newCustNotes}
                        onChange={(e) => setNewCustNotes(e.target.value)}
                        className="w-full px-3 py-2 spatial-input rounded-xl text-xs"
                      />
                    </div>
                  </div>

                  <div className="flex flex-col sm:flex-row sm:justify-end pt-1">
                    {matchedCustomers.length === 0 && (
                      <Button
                        loadingText="Registering…"
                        type="button"
                        variant="outline"
                        size="sm"
                        className="w-full sm:w-auto"
                        disabled={!isPublicIntake && canSearchPhone && !staffPhoneResult?.matches}
                        onClick={handleQuickCustomerCreate}
                      >
                        Register & Select
                      </Button>
                    )}
                  </div>
                </div>
              </div>
            </div>

            {/* Selected Customer Contact Details Preview */}
            {(() => {
              const selectedId = watch('customer_id');
              const sel = customers.find((c) => c.id === selectedId);
              if (!sel) return null;
              return (
                <div className="p-3.5 bg-[var(--spatial-bg-card-subtle)] rounded-xl border border-[var(--spatial-border)] hover:border-[#0071e3]/40 text-xs space-y-2 mt-2 transition-all">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <span className="font-semibold text-[var(--spatial-text-title)]">{sel.full_name}</span>
                      <span className="px-2 py-0.5 rounded-full bg-[var(--spatial-bg-card)] border border-[var(--spatial-border)] text-[var(--spatial-text-muted)] text-[10px] font-medium">
                        {sel.user_type || 'End User'} • {sel.gender || 'male'}
                      </span>
                    </div>
                    <span className="font-semibold text-[#0071e3] dark:text-[#0a84ff] text-[11px] tracking-tight">{sel.customer_code}</span>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 pt-1 text-[11px]">
                    <div>
                      <span className="text-[var(--spatial-text-muted)]">Primary Phone:</span>
                      <p className="font-medium text-[var(--spatial-text-title)] tabular-nums">{sel.phone || 'N/A'}</p>
                    </div>
                    <div>
                      <span className="text-[var(--spatial-text-muted)]">Alternate Phone:</span>
                      <p className="font-medium text-[var(--spatial-text-title)] tabular-nums">{sel.alternate_phone || 'None'}</p>
                    </div>
                  </div>

                  <div className="flex items-center justify-between text-[11px] text-[var(--spatial-text-muted)] pt-1.5 border-t border-[var(--spatial-border)] flex-wrap gap-2">
                    <div>
                      <span>Mail ID:</span> <span className="text-[var(--spatial-text-title)] font-medium">{sel.email || 'None'}</span>
                    </div>
                    {sel.address && (
                      <div className="truncate max-w-sm">
                        <span>Address:</span> <span className="text-[var(--spatial-text-title)] font-medium">{sel.address}</span>
                      </div>
                    )}
                  </div>
                </div>
              );
            })()}

            <div className="pt-2 border-t border-[var(--spatial-border)]">
              <div>
                <label className="block text-xs font-semibold text-[var(--spatial-text-title)] uppercase tracking-wider mb-1">
                  Assign Technician (Optional)
                </label>
                <SpatialSelect
                  options={[
                    { value: '', label: '-- Unassigned (Lead tech will claim) --' },
                    ...technicians.map((t) => ({
                      value: t.id,
                      label: t.full_name,
                      badge: t.role_id,
                    })),
                  ]}
                  value={watch('assigned_technician_id')}
                  disabled={isPublicIntake}
                  onChange={(val) => setValue('assigned_technician_id', val, { shouldValidate: true })}
                  placeholder="-- Select Technician --"
                />
                <input type="hidden" {...register('assigned_technician_id')} />
              </div>
            </div>
          </div>
        </Card>

        {/* Section 2: Device Information */}
        <Card
          title="2. Device Details"
          subtitle="Specifications and identification details"
          className="relative z-20"
          hover={false}
        >
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div data-error-field="device_brand">
              <label className={`block text-xs font-semibold uppercase tracking-wider mb-1 ${
                errors.device_brand ? 'text-rose-500 dark:text-rose-400' : 'text-[var(--spatial-text-title)]'
              }`}>
                Brand *
              </label>
              <SpatialSelect
                options={[
                  'Apple',
                  'Samsung',
                  'Google Pixel',
                  'Xiaomi / Redmi',
                  'OnePlus',
                  'Motorola',
                  'Oppo / Vivo',
                  'Realme',
                  'Other Brand',
                ]}
                value={watch('device_brand')}
                onChange={(val) => {
                  setValue('device_brand', val, { shouldValidate: true });
                  if (val && val.trim().toLowerCase() === 'apple') {
                    setValue('device_os', 'iOS', { shouldValidate: true });
                  } else if (val) {
                    setValue('device_os', 'Android', { shouldValidate: true });
                  }
                }}
                placeholder="-- Select Brand --"
                error={errors.device_brand?.message}
              />
              <input type="hidden" {...register('device_brand')} />
            </div>

            <div className="sm:col-span-2" data-error-field="device_model">
              <label className={`block text-xs font-semibold uppercase tracking-wider mb-1 ${
                errors.device_model ? 'text-rose-500 dark:text-rose-400' : 'text-[var(--spatial-text-title)]'
              }`}>
                Model Name / Number *
              </label>
              <input
                type="text"
                placeholder="e.g. iPhone 14 Pro / Galaxy S23 Ultra"
                {...register('device_model')}
                className={`w-full px-3 py-2 spatial-input rounded-xl text-xs ${
                  errors.device_model ? '!border-rose-500 !ring-2 !ring-rose-500/25' : ''
                }`}
              />
              {errors.device_model && (
                <p className="text-[11px] text-rose-500 mt-1">{errors.device_model.message}</p>
              )}
            </div>

            <div>
              <label className="block text-xs font-semibold text-[var(--spatial-text-title)] uppercase tracking-wider mb-1">Color</label>
              <input
                type="text"
                placeholder="e.g. Space Black, Midnight"
                {...register('device_color')}
                className="w-full px-3 py-2 spatial-input rounded-xl text-xs"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-[var(--spatial-text-title)] uppercase tracking-wider mb-1">Storage</label>
              {(watchedBrand || '').trim().toLowerCase() === 'apple' ? (
                isCustomStorage ? (
                  <div className="flex items-center gap-2">
                    <input
                      type="text"
                      placeholder="Enter custom storage (e.g. 1TB)"
                      value={watch('device_storage') || ''}
                      onChange={(e) => setValue('device_storage', e.target.value, { shouldValidate: true })}
                      className="w-full px-3 py-2 spatial-input rounded-xl text-xs"
                    />
                    <button
                      type="button"
                      onClick={() => { setIsCustomStorage(false); setValue('device_storage', '', { shouldValidate: true }); }}
                      className="shrink-0 px-2 py-2 text-[11px] font-semibold text-[#0071e3] dark:text-[#0a84ff] hover:bg-blue-500/10 rounded-lg"
                    >
                      Preset
                    </button>
                  </div>
                ) : (
                  <SpatialSelect
                    options={['16GB', '32GB', '64GB', '128GB', '256GB', '512GB', '1TB', '2TB', 'Custom']}
                    value={watch('device_storage') || ''}
                    onChange={(val) => {
                      if (val === 'Custom') {
                        setIsCustomStorage(true);
                        setValue('device_storage', '', { shouldValidate: true });
                      } else {
                        setValue('device_storage', val, { shouldValidate: true });
                      }
                    }}
                    placeholder="-- Select Storage --"
                  />
                )
              ) : (
                <input
                  type="text"
                  placeholder="e.g. 128GB, 256GB"
                  {...register('device_storage')}
                  className="w-full px-3 py-2 spatial-input rounded-xl text-xs"
                />
              )}
            </div>

            <div>
              <label className="block text-xs font-semibold text-[var(--spatial-text-title)] uppercase tracking-wider mb-1">Operating System</label>
              <SpatialSelect
                value={watch('device_os') || 'Android'}
                onChange={(val) => setValue('device_os', val, { shouldValidate: true })}
                options={[
                  { value: 'iOS', label: 'iOS' },
                  { value: 'Android', label: 'Android' },
                  { value: 'Other', label: 'Other' },
                ]}
              />
            </div>

            <div data-error-field="device_imei">
              <label className={`block text-xs font-semibold uppercase tracking-wider mb-1 ${
                errors.device_imei ? 'text-rose-500 dark:text-rose-400' : 'text-[var(--spatial-text-title)]'
              }`}>
                IMEI Number
              </label>
              <div className="relative">
                <input
                  type="text"
                  name={imeiRegister.name}
                  ref={imeiRegister.ref}
                  placeholder="15-digit IMEI (numbers only)"
                  inputMode="numeric"
                  maxLength={15}
                  onKeyDown={(e) => {
                    if (e.ctrlKey || e.metaKey || IMEI_EDITING_KEYS.has(e.key)) return;
                    if (/^\d$/.test(e.key)) return;
                    e.preventDefault();
                    triggerImeiAlphabetWarning();
                  }}
                  onPaste={(e) => {
                    e.preventDefault();
                    const pasted = e.clipboardData?.getData('text') || '';
                    const el = e.currentTarget;
                    const start = el.selectionStart ?? el.value.length;
                    const end = el.selectionEnd ?? el.value.length;
                    const sanitizedPaste = pasted.replace(/\D/g, '');
                    if (pasted !== sanitizedPaste) {
                      triggerImeiAlphabetWarning();
                    }
                    const nextVal = (el.value.slice(0, start) + sanitizedPaste + el.value.slice(end))
                      .replace(/\D/g, '')
                      .slice(0, 15);
                    setValue('device_imei', nextVal, { shouldValidate: true, shouldDirty: true });
                  }}
                  onChange={(e) => {
                    const raw = e.target.value;
                    const digitsOnly = raw.replace(/\D/g, '').slice(0, 15);
                    if (raw !== digitsOnly) {
                      e.target.value = digitsOnly;
                      triggerImeiAlphabetWarning();
                    }
                    imeiRegister.onChange(e);
                    if (errors.device_imei || digitsOnly.length === 15) {
                      trigger('device_imei');
                    }
                  }}
                  onBlur={(e) => {
                    imeiRegister.onBlur(e);
                    trigger('device_imei');
                  }}
                  className={`w-full px-3 pr-14 py-2 spatial-input rounded-xl text-xs font-mono ${
                    errors.device_imei
                      ? '!border-rose-500 !ring-2 !ring-rose-500/25'
                      : imeiAlphabetWarn
                        ? '!border-amber-500 !ring-2 !ring-amber-500/20'
                        : ''
                  }`}
                />
                {watchedImei.length > 0 && (
                  <span
                    className={`absolute right-3 top-1/2 -translate-y-1/2 text-[10px] font-mono font-semibold pointer-events-none ${
                      errors.device_imei
                        ? 'text-rose-500'
                        : watchedImei.length === 15
                          ? 'text-emerald-500'
                          : 'text-[var(--spatial-text-muted)]'
                    }`}
                  >
                    {watchedImei.length}/15
                  </span>
                )}
              </div>
              {errors.device_imei ? (
                <p className="text-[11px] text-rose-500 mt-1">
                  {errors.device_imei.message} ({watchedImei.length}/15 digits entered)
                </p>
              ) : imeiAlphabetWarn ? (
                <p className="text-[11px] text-amber-500 mt-1">
                  Numbers only (0–9). Alphabets and symbols are not allowed.
                </p>
              ) : null}
            </div>

            <div>
              <label className="block text-xs font-semibold text-[var(--spatial-text-title)] uppercase tracking-wider mb-1">Serial Number</label>
              <input
                type="text"
                placeholder="Serial Number"
                {...register('device_serial')}
                className="w-full px-3 py-2 spatial-input rounded-xl text-xs font-mono"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-[var(--spatial-text-title)] uppercase tracking-wider mb-1">Passcode / PIN</label>
              <input
                type="text"
                placeholder="For technician testing"
                {...register('device_passcode')}
                className="w-full px-3 py-2 spatial-input rounded-xl text-xs font-mono"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-[var(--spatial-text-title)] uppercase tracking-wider mb-1">Cosmetic Condition</label>
              <SpatialSelect
                options={[
                  'Wear And Tear (Normal use)',
                  'Mint / Flawless',
                  'Minor Scratches on Glass/Frame',
                  'Deep Scratches / Dents',
                  'Cracked Screen / Broken Glass',
                  'Swollen Battery / Back Lifted',
                  'Bent Chassis / Water Contact',
                ]}
                value={watch('device_cosmetic')}
                onChange={(val) => setValue('device_cosmetic', val, { shouldValidate: true })}
                placeholder="-- Select Cosmetic Condition --"
              />
              <input type="hidden" {...register('device_cosmetic')} />
            </div>
          </div>
        </Card>

        {/* Section 3: Customer Complaint */}
        <Card
          title="3. Customer Complaint"
          subtitle="Record verbatim issue reported by customer"
          className="relative z-10"
          hover={false}
        >
          <div data-error-field="customer_complaint">
            <label className={`block text-xs font-semibold uppercase tracking-wider mb-1 ${
              errors.customer_complaint ? 'text-rose-500 dark:text-rose-400' : 'text-[var(--spatial-text-title)]'
            }`}>
              Reported Issue / Problem Description *
            </label>
            <textarea
              rows={3}
              maxLength={100}
              placeholder="e.g. Mobile is not charging. Dropped yesterday and screen flickers with horizontal lines."
              {...register('customer_complaint')}
              className={`w-full px-3.5 py-2.5 spatial-input rounded-xl text-xs leading-relaxed ${
                errors.customer_complaint ? '!border-rose-500 !ring-2 !ring-rose-500/25' : ''
              }`}
            />
            {errors.customer_complaint && (
              <p className="text-[11px] text-rose-500 mt-1">{errors.customer_complaint.message}</p>
            )}
          </div>
        </Card>

        {/* Section 4: Device Condition Checklist at Intake */}
        <Card
          title="4. Inward Condition Checklist (14-Point Inspection)"
          subtitle="Record cosmetic and functional state matching the Service Order & Invoice checklist"
          className="relative z-[5]"
          hover={false}
          action={
            <button
              type="button"
              onClick={handleMarkAllFunctional}
              className="text-xs font-medium text-[#0071e3] dark:text-[#0a84ff] bg-blue-500/10 px-2.5 py-1 rounded-xl border border-blue-500/20 hover:bg-blue-500/20 transition-all active:scale-95"
            >
              ✓ All Functional / Good
            </button>
          }
        >
          <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-2.5">
            {INWARD_CHECKLIST_CONFIG.map((item) => {
              const currentVal = checklist[item.key] || item.defaultVal;
              const isYes = currentVal === 'Yes';
              const isNo = currentVal === 'No';

              return (
                <div
                  key={item.key}
                  className="p-2.5 rounded-xl border border-[var(--spatial-border)] bg-[var(--spatial-bg-card-subtle)] hover:border-[var(--spatial-border-highlight)] flex items-center justify-between gap-2 transition-all duration-150"
                >
                  <span className="text-xs font-medium text-[var(--spatial-text-title)] leading-snug">{item.label}</span>
                  <div className="flex items-center rounded-lg p-0.5 bg-[var(--spatial-bg-card)] border border-[var(--spatial-border)] shrink-0">
                    <button
                      type="button"
                      onClick={() => handleChecklistToggle(item.key, 'Yes')}
                      className={`px-2.5 py-1 rounded-md text-xs font-semibold transition-all active:scale-95 ${
                        isYes
                          ? item.type === 'working'
                            ? 'bg-emerald-600 text-white shadow-xs'
                            : 'bg-rose-600 text-white shadow-xs'
                          : 'text-[var(--spatial-text-muted)] hover:text-[var(--spatial-text-title)]'
                      }`}
                    >
                      Yes
                    </button>
                    <button
                      type="button"
                      onClick={() => handleChecklistToggle(item.key, 'No')}
                      className={`px-2.5 py-1 rounded-md text-xs font-semibold transition-all active:scale-95 ${
                        isNo
                          ? item.type === 'working'
                            ? 'bg-rose-600 text-white shadow-xs'
                            : 'bg-emerald-600 text-white shadow-xs'
                          : 'text-[var(--spatial-text-muted)] hover:text-[var(--spatial-text-title)]'
                      }`}
                    >
                      No
                    </button>
                  </div>
                </div>
              );
            })}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 mt-4 pt-4 border-t border-[var(--spatial-border)] sm:items-end">
            <div>
              <label className="flex items-center gap-2 cursor-pointer p-2.5 rounded-xl border border-rose-500/25 bg-rose-500/10 hover:bg-rose-500/15 transition-all duration-150">
                <input
                  type="checkbox"
                  {...register('water_damage')}
                  className="w-4 h-4 text-rose-600 rounded focus:ring-rose-500 accent-rose-500"
                />
                <span className="text-xs font-semibold text-rose-500 dark:text-rose-400 flex items-center gap-1.5">
                  <ShieldAlert className="w-4 h-4" />
                  Liquid / Water Damage Suspected
                </span>
              </label>
            </div>
            <div>
              <label className="block text-xs font-semibold text-[var(--spatial-text-title)] uppercase tracking-wider mb-1">
                Additional Intake Condition Notes
              </label>
              <input
                type="text"
                placeholder="Additional intake condition notes (e.g. Minor hairline scratch on rear camera lens)"
                {...register('condition_notes')}
                className="w-full px-3 py-2.5 spatial-input rounded-xl text-xs"
              />
            </div>
          </div>
        </Card>

        {/* Section 5: Accessories Received */}
        <Card
          title="5. Accessories Received"
          subtitle="Items customer handed over with the device"
          className="relative z-[1]"
          hover={false}
        >
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
            {ACCESSORIES_OPTIONS.map((acc) => {
              const checked = selectedAccessories.includes(acc);
              return (
                <button
                  type="button"
                  key={acc}
                  onClick={() => toggleAccessory(acc)}
                  className={`p-2.5 rounded-xl border text-left text-xs font-medium transition-all duration-150 flex items-center gap-2 cursor-pointer active:scale-95 ${
                    checked
                      ? 'border-[#0071e3] bg-blue-500/10 text-[var(--spatial-text-title)] font-semibold shadow-xs ring-1 ring-[#0071e3]/30'
                      : 'spatial-inner-box hover:border-[var(--spatial-border-highlight)] text-[var(--spatial-text-muted)] hover:text-[var(--spatial-text-title)]'
                  }`}
                >
                  <span className={`w-4 h-4 rounded-md border flex items-center justify-center shrink-0 ${
                    checked ? 'bg-[#0071e3] border-[#0071e3] text-white' : 'border-[var(--spatial-border)]'
                  }`}>
                    {checked && '✓'}
                  </span>
                  <span>{acc}</span>
                </button>
              );
            })}
          </div>
        </Card>

        {/* Submit Bar */}
        <div className="spatial-card p-4 rounded-2xl flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <p className="text-xs text-[var(--spatial-text-muted)]">
            {isPublicIntake ? 'Choose Create Service Order to share these details with the shop and receive your job number.' : <>A unique Job Number <span className="font-mono font-semibold text-[var(--spatial-text-title)]">(JOB-2026-XXXXXX)</span> will be generated automatically.</>}
          </p>
          <div className="flex items-center justify-end gap-3">
            <Button
              variant="outline"
              onClick={() => isPublicIntake ? intake.onCancel() : navigate('/jobs')}
            >
              Cancel
            </Button>
            <Button
              loadingText="Creating…"
              type="submit"
              icon={FileCheck}
              loading={isSubmitting}
            >
              Create Service Order
            </Button>
          </div>
        </div>
      </SubmitForm>

      {/* Inline Quick Customer Modal */}
      <Modal
        isOpen={isNewCustModalOpen}
        onClose={() => setIsNewCustModalOpen(false)}
        title="Register New Customer"
        subtitle="Record complete contact details & alternate WhatsApp for in-repair communications"
      >
        <SubmitForm onSubmit={handleQuickCustomerCreate} className="space-y-3.5">
          {/* Note Callout */}
          <div className="p-3 bg-amber-500/10 border border-amber-500/30 rounded-xl text-[11px] text-amber-700 dark:text-amber-300 leading-snug">
            <strong>⚠️ Important Note:</strong> When the customer submits their phone for repair, their WhatsApp on that device is no longer accessible. Be sure to collect an <strong>Alternate WhatsApp Number</strong> (secondary phone or family member) so they receive status notifications!
          </div>

          <div>
            <label className="block text-xs font-semibold text-[var(--spatial-text-title)] uppercase tracking-wider mb-1">
              Full Name *
            </label>
            <input
              type="text"
              required
              placeholder="e.g. Rahul Sharma"
              value={newCustName}
              onChange={(e) => setNewCustName(e.target.value)}
              className="w-full px-3 py-2 spatial-input rounded-xl text-xs"
            />
          </div>

          {/* Email / Mail ID */}
          <div>
            <label className="block text-xs font-semibold text-[var(--spatial-text-title)] uppercase tracking-wider mb-1">
              Email Address (Mail ID) *
            </label>
            <input
              type="email"
              required
              placeholder="e.g. customer@example.com"
              value={newCustEmail}
              onChange={(e) => setNewCustEmail(e.target.value)}
              className="w-full px-3 py-2 spatial-input rounded-xl text-xs"
            />
          </div>

          {/* Date of Birth (for birthday wishes) */}
          <DateOfBirthField
            value={newCustDob}
            onChange={setNewCustDob}
            labelClassName="block text-xs font-semibold text-[var(--spatial-text-title)] uppercase tracking-wider mb-1"
          />

          {/* Primary Phone & Primary WhatsApp */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-[var(--spatial-text-title)] uppercase tracking-wider mb-1">
                Primary Phone Number *
              </label>
              <input
                type="tel"
                required
                inputMode="numeric"
                maxLength={PHONE_NUMBER_LENGTH}
                pattern="[0-9]{10}"
                {...numberInputProps({ allowDecimal: false })}
                placeholder="e.g. 9876543210"
                value={newCustPhone}
                onChange={(e) => {
                  const phone = sanitizePhoneNumber(e.target.value);
                  setNewCustPhone(phone);
                  if (newCustSameAsPhone) setNewCustWhatsapp(phone);
                }}
                className="w-full px-3 py-2 spatial-input rounded-xl text-xs font-mono"
              />
              <label className="flex items-center gap-2 mt-2 cursor-pointer text-xs text-[var(--spatial-text-body)] select-none">
                <input
                  type="checkbox"
                  checked={newCustSameAsPhone}
                  onChange={(e) => {
                    const checked = e.target.checked;
                    setNewCustSameAsPhone(checked);
                    if (checked) {
                      setNewCustWhatsapp(newCustPhone);
                    }
                  }}
                  className="w-4 h-4 text-[#0071e3] rounded accent-[#0071e3]"
                />
                <span className="font-medium">WhatsApp number is same as Phone number</span>
              </label>
            </div>

            {!newCustSameAsPhone && (
              <div>
                <label className="block text-xs font-semibold text-[var(--spatial-text-title)] uppercase tracking-wider mb-1">
                  Primary WhatsApp Number *
                </label>
                <input
                  type="tel"
                  required={!newCustSameAsPhone}
                  inputMode="numeric"
                  maxLength={PHONE_NUMBER_LENGTH}
                  pattern="[0-9]{10}"
                  {...numberInputProps({ allowDecimal: false })}
                  placeholder="Enter separate WhatsApp number"
                  value={newCustWhatsapp}
                  onChange={(e) => setNewCustWhatsapp(sanitizePhoneNumber(e.target.value))}
                  className="w-full px-3 py-2 spatial-input rounded-xl text-xs font-mono"
                />
              </div>
            )}
          </div>

          {/* Checkbox for Alternate Phone Number */}
          <div className="pt-0.5">
            <label className="flex items-center gap-2 cursor-pointer text-xs text-[var(--spatial-text-title)] select-none font-medium">
              <input
                type="checkbox"
                checked={newCustHasAltPhone}
                onChange={(e) => {
                  const checked = e.target.checked;
                  setNewCustHasAltPhone(checked);
                  if (!checked) {
                    setNewCustAltPhone('');
                    setNewCustAltWhatsapp('');
                  }
                }}
                className="w-4 h-4 text-[#0071e3] rounded accent-[#0071e3] cursor-pointer"
              />
              <span>Add Alternate Phone Number (In-Repair Contact)</span>
            </label>
          </div>

          {/* Alternate Phone & Alternate WhatsApp (Only shown when checkbox is checked) */}
          {newCustHasAltPhone && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 p-3.5 bg-[var(--spatial-bg-card-subtle)] border border-emerald-500/30 rounded-2xl animate-in fade-in duration-200">
              <div>
                <label className="block text-xs font-semibold text-[var(--spatial-text-title)] uppercase tracking-wider mb-1">
                  Alternate Phone Number
                </label>
                <input
                  type="tel"
                  inputMode="numeric"
                  maxLength={PHONE_NUMBER_LENGTH}
                  pattern="[0-9]{10}"
                  {...numberInputProps({ allowDecimal: false })}
                  placeholder="e.g. 9123456780"
                  value={newCustAltPhone}
                  onChange={(e) => {
                    const phone = sanitizePhoneNumber(e.target.value);
                    setNewCustAltPhone(phone);
                    if (!newCustAltWhatsapp) setNewCustAltWhatsapp(phone);
                  }}
                  className="w-full px-3 py-2 spatial-input rounded-xl text-xs font-mono"
                />
              </div>

              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="block text-xs font-bold text-emerald-600 dark:text-emerald-400 uppercase tracking-wider flex items-center gap-1">
                    <span>Alternate WhatsApp</span>
                  </label>
                  {newCustAltPhone && (
                    <button
                      type="button"
                      onClick={() => setNewCustAltWhatsapp(newCustAltPhone)}
                      className="text-[10px] text-emerald-600 dark:text-emerald-400 hover:underline cursor-pointer"
                    >
                      Same as Alt Phone
                    </button>
                  )}
                </div>
                <input
                  type="tel"
                  inputMode="numeric"
                  maxLength={PHONE_NUMBER_LENGTH}
                  pattern="[0-9]{10}"
                  {...numberInputProps({ allowDecimal: false })}
                  placeholder="Active WP number during repair"
                  value={newCustAltWhatsapp}
                  onChange={(e) => setNewCustAltWhatsapp(sanitizePhoneNumber(e.target.value))}
                  className="w-full px-3 py-2 spatial-input rounded-xl text-xs font-mono border-emerald-500/40 focus:border-emerald-500"
                />
                <p className="text-[10px] text-emerald-600 dark:text-emerald-400 mt-1">
                  Used for instant repair notifications while main phone is in shop
                </p>
              </div>
            </div>
          )}

          {/* Address Fields */}
          <div>
            <label className="block text-xs font-semibold text-[var(--spatial-text-title)] uppercase tracking-wider mb-1">
              Address (Street / Area)
            </label>
            <input
              type="text"
              placeholder="e.g. PASODARA, SURAT, GUJARAT, 394107"
              value={newCustAddress}
              onChange={(e) => setNewCustAddress(e.target.value)}
              className="w-full px-3 py-2 spatial-input rounded-xl text-xs"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-xs font-semibold text-[var(--spatial-text-title)] uppercase tracking-wider mb-1">
                City
              </label>
              <input
                type="text"
                placeholder="City (e.g. Surat)"
                value={newCustCity}
                onChange={(e) => setNewCustCity(e.target.value)}
                className="w-full px-3 py-2 spatial-input rounded-xl text-xs"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-[var(--spatial-text-title)] uppercase tracking-wider mb-1">
                State
              </label>
              <input
                type="text"
                placeholder="State (e.g. Gujarat)"
                value={newCustState}
                onChange={(e) => setNewCustState(e.target.value)}
                className="w-full px-3 py-2 spatial-input rounded-xl text-xs"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-[var(--spatial-text-title)] uppercase tracking-wider mb-1">
                Postal Code
              </label>
              <input
                type="text"
                placeholder="Postal Code"
                value={newCustPostalCode}
                onChange={(e) => setNewCustPostalCode(e.target.value)}
                className="w-full px-3 py-2 spatial-input rounded-xl text-xs font-mono"
              />
            </div>
          </div>

          <div className="flex items-center justify-end gap-2 pt-3 border-t border-[var(--spatial-border)]">
            <Button variant="outline" size="sm" onClick={() => setIsNewCustModalOpen(false)}>
              Cancel
            </Button>
            <Button loadingText="Saving…" type="submit" size="sm">
              Save & Select Customer
            </Button>
          </div>
        </SubmitForm>
      </Modal>
    </div>
  );
};
