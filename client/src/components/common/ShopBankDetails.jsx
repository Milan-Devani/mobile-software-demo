export const ShopBankDetails = ({ details, className = '' }) => {
  const fields = [
    ['bank_name', 'Bank'], ['account_name', 'Account holder'],
    ['account_number', 'Account'], ['branch', 'Branch'],
    ['ifsc', 'IFSC / Routing'], ['upi_id', 'UPI'],
  ].filter(([key]) => typeof details?.[key] === 'string' && details[key].trim());
  if (!fields.length) return null;
  return <div className={`text-[9px] leading-snug ${className}`}>
    {fields.map(([key, label]) => <span key={key} className="mr-3 inline-block">{label}: {details[key]}</span>)}
  </div>;
};
