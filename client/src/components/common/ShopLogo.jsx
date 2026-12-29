import { useState } from 'react';
import { getShopDetails, getShopLogo } from '../../utils/shopProfile';

export const ShopLogo = ({ shop, dark = false, className = '', fallback = null }) => {
  const [failedUrls, setFailedUrls] = useState([]);
  const candidates = { ...shop };
  for (const field of ['logo_url', 'logo_url_dark', 'logo']) {
    if (failedUrls.includes(candidates[field]?.trim())) candidates[field] = '';
  }
  const url = getShopLogo(candidates, { dark });
  if (!url) return fallback;
  return <img src={url} alt={getShopDetails(shop).name} className={className} onError={() => setFailedUrls(previous => [...previous, url])} />;
};
