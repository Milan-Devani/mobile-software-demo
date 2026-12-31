import { useState } from 'react';
import { getShopDetails, getShopLogo } from '../../utils/shopProfile';

export const ShopLogo = ({ shop, dark = false, className = '', fallback = null }) => {
  const [failedUrl, setFailedUrl] = useState('');
  const url = getShopLogo(shop, { dark });
  if (!url || url === failedUrl) return fallback;
  return <img src={url} alt={getShopDetails(shop).name} className={className} onError={() => setFailedUrl(url)} />;
};
