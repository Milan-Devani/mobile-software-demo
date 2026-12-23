import compression from 'compression';
import { constants } from 'node:zlib';

// Compress text responses with modest CPU cost. Streaming events and binary
// downloads keep their existing delivery behavior; no-transform is respected.
export const responseCompression = compression({
  threshold: 1024,
  level: 4,
  brotli: { params: { [constants.BROTLI_PARAM_QUALITY]: 4 } },
  filter: (req, res) => {
    const type = String(res.getHeader('Content-Type') || '').split(';')[0].trim().toLowerCase();
    if (type === 'text/event-stream') return false;
    const isText = type.startsWith('text/') || type.endsWith('+json') ||
      ['application/json', 'application/javascript', 'application/xml', 'image/svg+xml'].includes(type);
    return isText && compression.filter(req, res);
  },
});
