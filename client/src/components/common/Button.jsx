import React, { createContext, useContext, useState, useRef, useEffect } from 'react';
import { Loader2 } from 'lucide-react';

const FormBusy = createContext(false);

// Guard the submit event itself so Enter and external submit buttons use the same lock.
export function SubmitForm({ onSubmit, ...props }) {
  const pending = useRef(false);
  const [busy, setBusy] = useState(false);

  const submit = async (event) => {
    if (pending.current) {
      event.preventDefault();
      return;
    }
    pending.current = true;
    try {
      const result = onSubmit(event);
      if (result && typeof result.then === 'function') {
        setBusy(true);
        await result;
      }
    } finally {
      pending.current = false;
      setBusy(false);
    }
  };

  return (
    <FormBusy.Provider value={busy}>
      <form {...props} onSubmit={submit} aria-busy={busy} />
    </FormBusy.Provider>
  );
}

export const Button = ({
  children,
  type = 'button',
  variant = 'primary', // primary, secondary, outline, danger, success, ghost
  size = 'md', // sm, md, lg
  loading = false,
  loadingText,
  cooldownMs = variant === 'unstyled' ? 0 : 300,
  disabled = false,
  icon: Icon,
  className = '',
  onClick,
  ...props
}) => {
  const [internalLoading, setInternalLoading] = useState(false);
  const isLockedRef = useRef(false);
  const isMountedRef = useRef(true);
  const cooldownRef = useRef(null);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      if (cooldownRef.current) {
        clearTimeout(cooldownRef.current);
        cooldownRef.current = null;
      }
    };
  }, []);

  const formBusy = useContext(FormBusy);
  const isBusy = Boolean(loading || internalLoading || (type === 'submit' && formBusy));
  const isDisabled = disabled || isBusy;

  const handleClick = async (e) => {
    // Synchronous guard against double-clicks and microtask queue spam
    if (isDisabled || isLockedRef.current) {
      if (e && typeof e.preventDefault === 'function') {
        e.preventDefault();
        e.stopPropagation();
      }
      return;
    }

    // Lock immediately synchronously
    isLockedRef.current = true;

    // Clear any pending cooldown from a previous click
    if (cooldownRef.current) {
      clearTimeout(cooldownRef.current);
      cooldownRef.current = null;
    }

    try {
      if (onClick) {
        const result = onClick(e);
        // If the click handler returned a Promise, show the spinner until it settles
        if (result && typeof result.then === 'function') {
          setInternalLoading(true);
          try {
            await result;
          } finally {
            // Release the spinner BEFORE any cooldown so a blocked main thread
            // (e.g. window.print()) can never leave the button stuck spinning.
            if (isMountedRef.current) setInternalLoading(false);
          }
        }
      }
    } finally {
      // Cooldown to prevent ghost clicks or rapid touch bounces
      if (cooldownMs > 0 && isMountedRef.current) {
        cooldownRef.current = setTimeout(() => {
          isLockedRef.current = false;
          cooldownRef.current = null;
        }, cooldownMs);
      } else {
        isLockedRef.current = false;
      }
    }
  };

  const spinner = <Loader2 aria-hidden="true" className="w-4 h-4 animate-spin shrink-0" />;

  // Preserve custom toolbar, table and icon button markup and classes when idle.
  if (variant === 'unstyled') {
    return (
      <button
        {...props}
        type={type}
        className={className}
        disabled={isDisabled}
        onClick={handleClick}
        aria-busy={isBusy}
      >
        {isBusy ? (
          <>
            {spinner}
            <span className={loadingText ? undefined : 'sr-only'}>{loadingText || 'Working…'}</span>
          </>
        ) : children}
      </button>
    );
  }

  const baseClasses = 'inline-flex items-center justify-center font-medium rounded-xl transition-all duration-140 ease-out focus:outline-none focus:ring-2 focus:ring-[#0071e3]/30 dark:focus:ring-[#0a84ff]/40 disabled:opacity-45 disabled:cursor-not-allowed select-none active:scale-[0.98] cursor-pointer';

  const variantClasses = {
    primary: 'spatial-btn-primary',
    secondary: 'spatial-btn-secondary',
    outline: 'border border-[var(--spatial-border)] text-[var(--spatial-text-title)] bg-[var(--spatial-bg-card-subtle)] hover:bg-[var(--spatial-bg-card-hover)] hover:border-[var(--spatial-border-hover)] shadow-2xs',
    danger: 'bg-[#ff3b30] hover:bg-[#e03126] text-white shadow-xs dark:bg-[#ff453a] dark:hover:bg-[#ff5b52] active:scale-[0.98]',
    success: 'bg-[#34c759] hover:bg-[#2db84f] text-white shadow-xs dark:bg-[#30d158] dark:hover:bg-[#43d968] active:scale-[0.98]',
    ghost: 'text-[var(--spatial-text-muted)] hover:text-[var(--spatial-text-title)] hover:bg-[var(--spatial-bg-card-hover)]',
  };

  const sizeClasses = {
    sm: 'text-xs px-3 py-1.5 gap-1.5',
    md: 'text-xs sm:text-[13px] px-3.5 py-2 gap-2',
    lg: 'text-sm sm:text-base px-4 py-2.5 gap-2.5',
  };

  return (
    <button
      type={type}
      disabled={isDisabled}
      onClick={handleClick}
      aria-busy={isBusy}
      className={`${baseClasses} ${variantClasses[variant] || variantClasses.primary} ${sizeClasses[size] || sizeClasses.md} ${className}`}
      {...props}
    >
      {isBusy ? (
        spinner
      ) : Icon ? (
        <Icon className="w-4 h-4 shrink-0" />
      ) : null}
      <span className="inline-flex items-center justify-center gap-1.5 leading-none">
        {isBusy && loadingText ? loadingText : children}
      </span>
    </button>
  );
};

export default Button;
