import { useEffect, useState } from 'react';
import { Copy, Download, ExternalLink, QrCode } from 'lucide-react';
import QRCode from 'qrcode';
import toast from 'react-hot-toast';
import { Button } from '../common/Button';
import { Modal } from '../common/Modal';
import { LoadingSpinner } from '../common/Card';
import { repairIntakeService } from '../../services/repairIntakeService';
import { copyTextToClipboard } from '../../utils/clipboard';

export const CustomerIntakeQr = () => {
  const [open, setOpen] = useState(false);
  const [details, setDetails] = useState(null);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!open) return;
    let active = true;
    (async () => {
      try {
        const shop = await repairIntakeService.getStaffShop();
        if (!shop?.id) throw new Error('Save your shop profile before creating an intake QR code.');
        const url = new URL(`/intake/${encodeURIComponent(shop.id)}`, window.location.origin).href;
        const image = await QRCode.toDataURL(url, { width: 768, margin: 4, errorCorrectionLevel: 'M', color: { dark: '#000000', light: '#ffffff' } });
        if (active) setDetails({ shop, url, image });
      } catch (err) {
        if (active) setError(err.message || 'Unable to generate the QR code.');
      }
    })();
    return () => { active = false; };
  }, [open, attempt]);

  const localOnly = ['localhost', '127.0.0.1', '[::1]'].includes(window.location.hostname);
  return (
    <>
      <Button variant="outline" icon={QrCode} loading={open && !details && !error} loadingText="Generating QR…" onClick={() => { setDetails(null); setError(''); setOpen(true); }} className="w-full sm:w-auto shrink-0">Customer intake QR</Button>
      <Modal isOpen={open} onClose={() => setOpen(false)} title="Customer repair intake QR" subtitle="Display this at your counter for customers to scan." maxWidth="max-w-lg">
        {!details && !error && <LoadingSpinner label="Preparing your shop QR code..." />}
        {error && <div className="space-y-4"><p role="alert" className="text-sm text-rose-500">{error}</p><Button onClick={() => { setDetails(null); setError(''); setAttempt(value => value + 1); }}>Try again</Button></div>}
        {details && <div className="space-y-5">
          <div className="text-center">
            <h3 className="font-semibold text-[var(--spatial-text-title)]">{details.shop.name}</h3>
            <p className="text-xs text-[var(--spatial-text-muted)] mt-1">Scan at the shop and allow precise location to create your repair sheet.</p>
            <img src={details.image} alt="Scan to open the customer repair intake form" className="mx-auto mt-4 w-full max-w-64 rounded-2xl bg-white" width="256" height="256" />
          </div>
          {(localOnly || window.location.protocol !== 'https:') && <p className="rounded-xl border border-amber-500/25 bg-amber-500/10 p-3 text-xs text-amber-700 dark:text-amber-300">Open the app at its public HTTPS address before downloading a QR for customers. Their phones need a reachable, secure address to share location.</p>}
          <div>
            <label htmlFor="customer-intake-url" className="block text-xs font-medium text-[var(--spatial-text-muted)] mb-2">Customer form link</label>
            <input id="customer-intake-url" readOnly value={details.url} onFocus={event => event.target.select()} className="spatial-input w-full min-w-0 rounded-xl px-3 py-2.5 text-xs" />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <Button loadingText="Copying…" variant="outline" icon={Copy} onClick={async () => {
              if (await copyTextToClipboard(details.url)) toast.success('Customer form link copied');
              else toast.error('Select and copy the link above.');
            }}>Copy link</Button>
            <a href={details.image} download="customer-repair-intake-qr.png" className="spatial-btn-primary inline-flex items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-xs font-medium"><Download className="w-4 h-4" />Download QR</a>
          </div>
          <a href={details.url} target="_blank" rel="noopener noreferrer" className="flex items-center justify-center gap-2 text-xs text-[#0071e3] dark:text-[#0a84ff] hover:underline"><ExternalLink className="w-3.5 h-3.5" />Preview customer form</a>
        </div>}
      </Modal>
    </>
  );
};
