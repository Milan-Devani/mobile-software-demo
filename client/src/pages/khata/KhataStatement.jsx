import { useRef } from 'react';
import { MessageCircle, Printer } from 'lucide-react';
import toast from 'react-hot-toast';
import { Modal } from '../../components/common/Modal';
import { Button } from '../../components/common/Button';
import { ShopLogo } from '../../components/common/ShopLogo';
import { getShopDetails, getShopLinksText } from '../../utils/shopProfile';
import { balance, cents, dateLabel, mobileLabel, money } from './khata';

export function entryDescription(e) {
  const charges = (e.bills || []).reduce((sum, b) => sum + b.value, 0);
  return [
    charges ? (e.type === 'add' ? 'Opening balance' : 'Charges') + ' ' + money(charges) : '',
    e.cash ? (e.cash > 0 ? 'Received ' : 'Paid ') + money(Math.abs(e.cash)) : '',
    !charges && !e.cash && (e.receive || e.pay) ? money(Math.abs(e.receive || e.pay)) : '',
    e.method && e.method !== 'NONE' ? e.method.replaceAll('_', ' ') : '',
    e.reversed ? (e.cash ? 'Payment reversed' : 'Reversed') : '',
  ]
    .filter(Boolean)
    .join(' · ');
}

export function shareText(dealer, text) {
  let digits = (dealer.whatsapp || dealer.mobile || '').replace(/\D/g, '');
  if (digits.length === 10) digits = '91' + digits;
  if (!digits) return toast.error('Add a WhatsApp number first.');
  window.open(
    'https://wa.me/' + digits + '?text=' + encodeURIComponent(text),
    '_blank',
    'noopener,noreferrer',
  );
}

export function KhataStatement({ shop: raw, dealer, entries, receipt, onClose }) {
  const shop = getShopDetails(raw);
  const sheet = useRef(null);
  const last = receipt ? entries[0]?.remaining : dealer;
  const title = receipt ? entries[0].label : 'Account statement';
  const summary = [balance('receive', last.receive), balance('pay', last.pay)].join(' · ');
  function share() {
    const detail = receipt
      ? entries.flatMap((e) => [
          e.number,
          dateLabel(e.date),
          entryDescription(e),
          ...e.lines.map(
            (m) => m.job + ' · ' + mobileLabel(m) + (m.charge != null ? ' · ' + money(cents(m.charge)) : ''),
          ),
        ])
      : entries.map((e) => [dateLabel(e.date), e.label, entryDescription(e)].filter(Boolean).join(' · '));
    shareText(
      dealer,
      ['*' + shop.name + '*', title, dealer.name, ...detail, summary, shop.phone, getShopLinksText(shop)]
        .filter(Boolean)
        .join('\n'),
    );
  }
  async function print() {
    if (document.fonts) await document.fonts.ready;
    await Promise.all([...sheet.current.querySelectorAll('img')].map((img) => img.decode().catch(() => {})));
    window.print();
  }
  return (
    <Modal
      isOpen
      onClose={onClose}
      title={title}
      maxWidth="max-w-3xl"
      footer={
        <div className="flex flex-wrap items-center justify-end gap-2">
          <Button variant="outline" icon={MessageCircle} onClick={share}>
            WhatsApp
          </Button>
          <Button loadingText="Preparing PDF…" icon={Printer} onClick={print}>
            Print / Save PDF
          </Button>
        </div>
      }
    >
      <article
        className="khata-sheet invoice-bill-sheet rounded-lg p-4 sm:p-7 text-sm [overflow-wrap:anywhere]"
        ref={sheet}
      >
        <header className="border-b-2 border-black pb-4 flex gap-3 items-center break-inside-avoid">
          <ShopLogo shop={shop} className="max-h-16 max-w-16 sm:max-w-24 object-contain" />
          <div className="min-w-0">
            <h2 className="font-bold text-xl text-inherit">{shop.name}</h2>
            <p>{shop.tagline}</p>
            <p className="text-xs">
              {shop.address} · {shop.phone} · {shop.email}
            </p>
          </div>
        </header>
        <div className="py-4 grid sm:grid-cols-2 gap-3 break-inside-avoid">
          <div>
            <b>{dealer.name}</b>
            <p>{dealer.mobile}</p>
            {dealer.address}
          </div>
          <div className="sm:text-right">
            <h3 className="text-lg font-bold text-inherit">{title}</h3>
            {receipt ? entries[0].number : 'Closing balances as of now'}
          </div>
        </div>
        {entries.map((e) => (
          <section
            key={e.id}
            className={`border-t border-zinc-300 py-3 space-y-1 ${receipt ? '' : 'break-inside-avoid'}`}
          >
            <div className="flex flex-wrap justify-between gap-x-2 gap-y-1">
              <b>
                {dateLabel(e.date)} · {e.label}
              </b>
              <span>{entryDescription(e)}</span>
            </div>
            <p className="text-xs">
              {e.number} · {e.staff} {e.reference}
            </p>
            {receipt && (
              <p className="text-xs">
                Before · {balance('receive', e.remaining.receive - e.receive)} ·{' '}
                {balance('pay', e.remaining.pay - e.pay)}
              </p>
            )}
            {receipt &&
              e.lines.map((l) => (
                <div
                  className="flex flex-col sm:flex-row gap-1 sm:gap-4 border-t border-zinc-300 py-3 break-inside-avoid"
                  key={l.id}
                >
                  <div className="min-w-0 flex-1">
                    <b>{mobileLabel(l)}</b>
                    <p className="text-xs">
                      {[l.job, l.imei && 'IMEI ' + l.imei].filter(Boolean).join(' · ')}
                    </p>
                    <p>{[l.issue, l.result?.replaceAll('_', ' ')].filter(Boolean).join(' · ')}</p>
                  </div>
                  <div className="sm:text-right tabular-nums">
                    <span className="text-xs">{l.charge != null ? 'Final charge' : 'Estimate'} </span>
                    <b className="sm:block">{money(cents(l.charge ?? l.estimate))}</b>
                  </div>
                </div>
              ))}
            {!receipt && (
              <div className="text-xs">
                {balance('receive', e.remaining.receive)} · {balance('pay', e.remaining.pay)}
              </div>
            )}
          </section>
        ))}
        <p className="font-bold mt-3 border-t-2 border-black pt-3">{summary}</p>
        <p className="whitespace-pre-line text-xs mt-3">{getShopLinksText(shop)}</p>
        <div className="pt-14 flex justify-between gap-3 break-inside-avoid">
          <span>Received by</span>
          <span className="text-right">Authorized signatory</span>
        </div>
      </article>
      <style>{`@media print {
      .khata-sheet > header {display:flex !important}
      .khata-sheet {padding:0}
      @page {margin:12mm}
      body:has(.khata-sheet) > *:not(:has(.khata-sheet)), body:has(.khata-sheet) *:has(.khata-sheet) > *:not(:has(.khata-sheet)):not(.khata-sheet) {display:none !important}
      body:has(.khata-sheet),body:has(.khata-sheet) *:has(.khata-sheet) {display:block!important;position:static!important;overflow:visible!important;transform:none!important;height:auto!important;max-height:none!important;max-width:none!important;margin:0!important;padding:0!important;border:0!important;box-shadow:none!important;background:white!important}
    }`}</style>
    </Modal>
  );
}
