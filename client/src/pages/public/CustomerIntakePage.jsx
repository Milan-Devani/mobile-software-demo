import { useCallback, useEffect, useRef, useState } from 'react';
import { useParams } from 'react-router-dom';
import { AlertCircle, CheckCircle2, Mail } from 'lucide-react';
import { Card, LoadingSpinner } from '../../components/common/Card';
import { Button } from '../../components/common/Button';
import { JobCreate } from '../jobs/JobCreate';
import { repairIntakeService } from '../../services/repairIntakeService';
import { ShopLogo } from '../../components/common/ShopLogo';
import { ShopLinks } from '../../components/common/ShopLinks';
import { useTheme } from '../../context/ThemeContext';
import { applyShopDocumentBranding } from '../../utils/shopProfile';

const EMPTY_CUSTOMERS = [];
const EMPTY_VERIFICATION = { customers: EMPTY_CUSTOMERS, phone: '', customer_token: '' };
const validEmail = value => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim());
const contactKey = (phone, email) => `${phone}:${email.trim().toLowerCase()}`;
function newId() {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 15) | 64;
  bytes[8] = (bytes[8] & 63) | 128;
  const hex = Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
function savedSubmission(key) {
  try {
    const saved = JSON.parse(sessionStorage.getItem(key));
    if (/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(saved?.id || '')) return saved;
  } catch { /* Optional storage. */ }
  return { id: newId(), receipt: null };
}
function savedVerification(key) {
  const fragment = new URLSearchParams(window.location.hash.slice(1)).get('customer');
  if (fragment) return fragment;
  try { return sessionStorage.getItem(key) || ''; } catch { return ''; }
}

function RepairIntake({ shopId }) {
  const { isDark } = useTheme();
  const storageKey = `repair-intake:${shopId}`;
  const verificationKey = `repair-intake-customer:${shopId}`;
  const [submission, setSubmission] = useState(() => savedSubmission(storageKey));
  const [verificationToken, setVerificationToken] = useState(() => savedVerification(verificationKey));
  const [verified, setVerified] = useState(EMPTY_VERIFICATION);
  const [shop, setShop] = useState(null);
  useEffect(() => { if (shop) applyShopDocumentBranding(shop); }, [shop]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [lookupMessage, setLookupMessage] = useState('');
  const [lookupError, setLookupError] = useState('');
  const [sendingLink, setSendingLink] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [formVersion, setFormVersion] = useState(0);
  const currentContact = useRef('');
  const submitting = useRef(false);
  const successRef = useRef(null);

  useEffect(() => {
    // Never persist customer addresses, dates of birth, notes or device PINs.
    try { sessionStorage.setItem(storageKey, JSON.stringify(submission)); } catch { /* Optional storage. */ }
  }, [storageKey, submission]);

  useEffect(() => {
    const openEmailLink = () => {
      const token = new URLSearchParams(window.location.hash.slice(1)).get('customer');
      if (token) setVerificationToken(token);
    };
    window.addEventListener('hashchange', openEmailLink);
    return () => window.removeEventListener('hashchange', openEmailLink);
  }, []);

  useEffect(() => {
    let active = true;
    // Email tokens stay out of request URLs, referrers and browser history.
    if (new URLSearchParams(window.location.hash.slice(1)).has('customer')) {
      window.history.replaceState(window.history.state, '', window.location.pathname + window.location.search);
    }
    if (submission.receipt) {
      setLoading(false);
      return;
    }
    (async () => {
      try {
        const profile = await repairIntakeService.getShop(shopId);
        if (!active) return;
        setShop(profile);
        if (verificationToken) {
          try {
            const result = await repairIntakeService.verifyCustomer(shopId, verificationToken);
            if (!active) return;
            currentContact.current = contactKey(result.phone, result.customers[0]?.email || '');
            setVerified(result);
            setLookupMessage('');
            setLookupError('');
            try { sessionStorage.setItem(verificationKey, result.customer_token); } catch { /* Optional storage. */ }
          } catch (error) {
            if (!active) return;
            if (error.code?.startsWith('INTAKE_LOCATION_')) throw error;
            setVerified(EMPTY_VERIFICATION);
            setLookupError(error.message);
            try { sessionStorage.removeItem(verificationKey); } catch { /* Optional storage. */ }
          }
        }
      } catch (error) {
        if (active) setLoadError(error.message);
      } finally { if (active) setLoading(false); }
    })();
    return () => { active = false; };
  }, [shopId, verificationToken, verificationKey, attempt, submission.receipt]);

  useEffect(() => { if (submission.receipt) successRef.current?.focus(); }, [submission.receipt]);

  const clearVerification = useCallback(() => {
    setVerified(EMPTY_VERIFICATION);
    setVerificationToken('');
    setLookupMessage('');
    setLookupError('');
    try { sessionStorage.removeItem(verificationKey); } catch { /* Optional storage. */ }
  }, [verificationKey]);

  const startNewSheet = () => {
    setLoading(true);
    setLoadError('');
    setAttempt(value => value + 1);
    clearVerification();
    setSubmission({ id: newId(), receipt: null });
    setFormVersion(value => value + 1);
  };

  const onContactChange = useCallback((phone, email) => {
    const key = contactKey(phone, email);
    if (currentContact.current === key) return;
    currentContact.current = key;
    setLookupMessage('');
    setLookupError('');
    if (verified.customers.length && (phone !== verified.phone || !verified.customers.some(customer => customer.email.trim().toLowerCase() === email.trim().toLowerCase()))) {
      setVerified(EMPTY_VERIFICATION);
      try { sessionStorage.removeItem(verificationKey); } catch { /* Optional storage. */ }
    }
  }, [verified, verificationKey]);

  const requestLookup = async (phone, email) => {
    if (sendingLink) return;
    const key = contactKey(phone, email);
    currentContact.current = key;
    setSendingLink(true);
    setLookupError('');
    setLookupMessage('');
    try {
      const result = await repairIntakeService.requestCustomerLookup(shopId, phone, email);
      if (currentContact.current === key) setLookupMessage(result.message);
    } catch (error) {
      if (currentContact.current === key) setLookupError(error.message);
    } finally { setSendingLink(false); }
  };

  const renderCustomerLookup = (phone, email, focusEmail, selectedId) => <div className="mt-2 space-y-2">
    {verified.customers.length ? <p role="status" className="text-xs text-emerald-600 dark:text-emerald-400">{selectedId ? 'Saved customer details filled.' : 'Email verified. Select your matching customer below to fill the saved details.'}</p> : phone.length === 10 && (
      <div className="rounded-xl border border-[var(--spatial-border)] bg-[var(--spatial-bg-card-subtle)] p-2 space-y-1">
        <p className="text-xs font-semibold">Look up saved details for {phone}</p>
        <p className="text-xs text-[var(--spatial-text-muted)]">{validEmail(email) ? 'Request a verification link at your saved email address.' : 'Enter the email address you used at the shop.'}</p>
        <Button key={validEmail(email) ? 'send' : 'enter'} variant="outline" size="sm" icon={Mail} loading={sendingLink} loadingText="Sending verification link..." onClick={() => validEmail(email) ? requestLookup(phone, email) : focusEmail()}>
          {validEmail(email) ? 'Send verification link' : 'Enter saved email'}
        </Button>
      </div>
    )}
    {lookupMessage && <p role="status" className="text-xs leading-relaxed text-[var(--spatial-text-muted)]">{lookupMessage}</p>}
    {lookupError && <p role="alert" className="text-xs text-rose-500">{lookupError}</p>}
  </div>;

  const onSubmit = async (job, customer) => {
    if (submitting.current) return;
    submitting.current = true;
    try {
      const useSavedCustomer = verified.customers.some(item => item.id === customer.id);
      const receipt = await repairIntakeService.submit(shopId, {
        submission_id: submission.id, consent: true,
        customer: useSavedCustomer ? { id: customer.id } : customer,
        customer_token: useSavedCustomer ? verified.customer_token : undefined,
        device: job.device_data, customer_complaint: job.customer_complaint,
        condition: job.device_condition, accessories_received: job.accessories_received,
      });
      setSubmission(current => ({ ...current, receipt }));
      clearVerification();
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (error) {
      if (error.code === 'INTAKE_VERIFICATION_INVALID') {
        setVerified(EMPTY_VERIFICATION);
        setLookupError(error.message);
        try { sessionStorage.removeItem(verificationKey); } catch { /* Optional storage. */ }
      }
      throw error;
    } finally { submitting.current = false; }
  };

  return <main className="min-h-dvh bg-[var(--spatial-bg-app)] text-[var(--spatial-text-title)] px-4 py-6 sm:px-6 sm:py-10">
    <div className="mx-auto w-full max-w-6xl space-y-5 sm:space-y-6">
      {loading ? <LoadingSpinner label="Checking your location. Allow precise location to open the shop repair form." fullPage /> : loadError ? <Card>
        <div className="py-8 text-center space-y-4"><AlertCircle className="mx-auto h-10 w-10 text-rose-500" /><h1 className="text-xl font-semibold">Unable to open repair intake</h1><p role="alert" className="text-sm text-[var(--spatial-text-muted)]">{loadError}</p><Button onClick={() => { setLoading(true); setLoadError(''); setAttempt(value => value + 1); }}>Try again</Button></div>
      </Card> : <>
        <ShopLogo shop={shop} dark={isDark} className="max-h-16 max-w-[220px] object-contain mb-2" /><p className="text-sm font-medium text-[var(--spatial-text-muted)]">{shop?.name}</p><ShopLinks shop={shop} className="text-xs mt-2" />
        {submission.receipt ? <Card>
          <div ref={successRef} tabIndex={-1} className="py-5 sm:py-8 text-center outline-none">
            <CheckCircle2 className="mx-auto w-14 h-14 text-emerald-500" />
            <h1 className="mt-4 text-xl font-semibold">Your repair sheet is submitted</h1>
            <p className="mt-2 text-sm text-[var(--spatial-text-muted)]">Show this reference to the team when handing over your device.</p>
            <p className="mx-auto my-6 max-w-lg break-all rounded-2xl border border-[var(--spatial-border)] bg-[var(--spatial-bg-card-subtle)] p-5 text-xl font-semibold tracking-wide">{submission.receipt.job_number}</p>
            <Button variant="outline" onClick={startNewSheet}>Submit another device</Button>
          </div>
        </Card> : <JobCreate key={formVersion} intake={{ verifiedCustomers: verified.customers, verifiedPhone: verified.phone, onContactChange, renderCustomerLookup, onSubmit, onCancel: startNewSheet }} />}
      </>}
    </div>
  </main>;
}

export const CustomerIntakePage = () => {
  const { shopId } = useParams();
  return <RepairIntake key={shopId} shopId={shopId} />;
};
