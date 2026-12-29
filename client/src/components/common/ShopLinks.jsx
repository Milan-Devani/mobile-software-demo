import { getShopLinks } from '../../utils/shopProfile';

export const ShopLinks = ({ shop, className = '' }) => {
  const links = getShopLinks(shop);
  if (!links.length) return null;
  return (
    <div className={`flex flex-wrap gap-x-3 gap-y-1 ${className}`}>
      {links.map(link => (
        <a key={link.label} href={link.url} target="_blank" rel="noopener noreferrer" className="underline break-all">
          {link.label}: {link.url}
        </a>
      ))}
    </div>
  );
};
