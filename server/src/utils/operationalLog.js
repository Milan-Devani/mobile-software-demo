const ERROR_NAMES = new Set([
  'Error', 'TypeError', 'RangeError', 'SyntaxError', 'ReferenceError', 'URIError',
  'EvalError', 'AggregateError', 'AxiosError', 'AbortError', 'TimeoutError',
  'AppError', 'FetchError', 'ProtocolError',
]);

// Free-form messages, stacks and provider responses may contain customer data,
// credentials or signed URLs. Keep only bounded diagnostic classifications.
export function safeErrorDetails(...errors) {
  const details = {};
  for (const error of errors) {
    if (!error || typeof error !== 'object') continue;
    try {
      if (ERROR_NAMES.has(error.name)) details.name = error.name;
      const code = String(error.code ?? '');
      if (/^(?:[A-Z][A-Z0-9_]{1,63}|\d{5})$/.test(code)) details.code = code;
      const status = error.response?.status ?? error.statusCode ?? error.status;
      if (Number.isInteger(status) && status >= 100 && status <= 599) details.status = status;
    } catch {
      // An unusual error object must never break the operation being logged.
    }
  }
  return details;
}

export function developmentLog(event) {
  if (process.env.NODE_ENV === 'development') console.debug(event);
}
