import { ShopLinks } from '../common/ShopLinks';
import { getShopDetails, getShopLogo } from '../../utils/shopProfile';
import React from 'react';
import { shopCurrencyFormatter, formatInvoiceDate } from '../../utils/billFormatters';

export const ExpenseStatementPrintable = ({
  shop: profile,
  entries = [],
  summary,
  startDate = '',
  endDate = '',
  printedAt = '',
}) => {
  const shop = getShopDetails(profile);
  const currencySymbol = shop?.currency_symbol || '₹';
  const formatIndianCurrency = shopCurrencyFormatter(shop);
  const net = Number(summary?.net_balance || 0);

  return (
    <div className="hidden print:block bg-white text-black p-6 font-sans text-xs">
      <div className="flex justify-between items-start border-b-2 border-slate-800 pb-4 mb-4">
        <div>
          {getShopLogo(shop) && <img src={getShopLogo(shop)} alt={shop.name} className="max-h-12 max-w-[160px] object-contain mb-2" />}
          <h1 className="text-xl font-black uppercase tracking-tight">{getShopDetails(shop).name}</h1>
          {shop?.address && <p className="text-[11px] text-slate-600 mt-0.5 max-w-md">{shop.address}</p>}
          {shop?.phone && <p className="text-[11px] text-slate-600">Phone: {shop.phone}</p>}
          <ShopLinks shop={shop} className="text-[10px]" />
        </div>
        <div className="text-right">
          <div className="text-base font-bold uppercase tracking-wider text-slate-800">
            Expense & Cash Statement
          </div>
          <div className="text-[11px] text-slate-600 mt-0.5">
            Printed: {printedAt ? formatInvoiceDate(printedAt) : '-'}
          </div>
          {(startDate || endDate) && (
            <div className="text-[11px] text-slate-600">
              Period: {startDate ? formatInvoiceDate(startDate) : 'Start'} to{' '}
              {endDate ? formatInvoiceDate(endDate) : 'Today'}
            </div>
          )}
        </div>
      </div>

      <div className="grid grid-cols-3 gap-3 border border-slate-300 rounded-lg p-3 mb-4 bg-slate-50">
        <div>
          <span className="text-[10px] uppercase font-bold text-slate-500 block">Got Money (Credit)</span>
          <strong className="text-sm font-mono text-emerald-700">
            {formatIndianCurrency(summary?.total_got || 0, true)}
          </strong>
        </div>
        <div>
          <span className="text-[10px] uppercase font-bold text-slate-500 block">Give Money (Debit)</span>
          <strong className="text-sm font-mono text-rose-700">
            {formatIndianCurrency(summary?.total_give || 0, true)}
          </strong>
        </div>
        <div className="text-right">
          <span className="text-[10px] uppercase font-bold text-slate-500 block">Net Balance</span>
          <strong className="text-sm font-mono text-slate-900">
            {net < 0
              ? `-${formatIndianCurrency(Math.abs(net), true)}`
              : formatIndianCurrency(net, true)}
          </strong>
        </div>
      </div>

      <table className="w-full border-collapse text-[11px]">
        <thead>
          <tr className="bg-slate-200 text-slate-800 border-y border-slate-400">
            <th className="py-2 px-2 text-left">Txn ID</th>
            <th className="py-2 px-2 text-left">Date</th>
            <th className="py-2 px-2 text-left">Type</th>
            <th className="py-2 px-2 text-left">Category & Particulars</th>
            <th className="py-2 px-2 text-left">Source</th>
            <th className="py-2 px-2 text-left">Mode</th>
            <th className="py-2 px-2 text-right">Got Money ({currencySymbol})</th>
            <th className="py-2 px-2 text-right">Give Money ({currencySymbol})</th>
          </tr>
        </thead>
        <tbody>
          {entries.map((entry, idx) => (
            <tr key={entry.id || idx} className="border-b border-slate-200">
              <td className="py-1.5 px-2 font-mono font-bold text-slate-800 whitespace-nowrap">
                {entry.transaction_id || '—'}
              </td>
              <td className="py-1.5 px-2 font-mono whitespace-nowrap">
                {formatInvoiceDate(entry.entry_date || entry.created_at)}
              </td>
              <td className="py-1.5 px-2 font-bold whitespace-nowrap">
                {entry.entry_type === 'GOT' ? 'GOT (Credit)' : 'GIVE (Debit)'}
              </td>
              <td className="py-1.5 px-2">
                <div className="font-semibold">{entry.category}</div>
                {entry.description && <div className="text-[10px] text-slate-600">{entry.description}</div>}
              </td>
              <td className="py-1.5 px-2 whitespace-nowrap">
                {entry.source_type === 'AUTO_REPAIR'
                  ? 'Auto Repair'
                  : entry.source_type === 'AUTO_SALE'
                    ? 'Auto Sale'
                    : 'Manual'}
              </td>
              <td className="py-1.5 px-2 whitespace-nowrap">{entry.payment_mode || 'CASH'}</td>
              <td className="py-1.5 px-2 text-right font-mono text-emerald-700 whitespace-nowrap">
                {entry.entry_type === 'GOT' ? formatIndianCurrency(entry.amount, true) : '-'}
              </td>
              <td className="py-1.5 px-2 text-right font-mono text-rose-700 whitespace-nowrap">
                {entry.entry_type === 'GIVE' ? formatIndianCurrency(entry.amount, true) : '-'}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
};
