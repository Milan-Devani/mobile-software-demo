import React, { useState, useRef, useEffect, useMemo } from 'react';
import { Package, ChevronDown, Search, X, Boxes, Loader2 } from 'lucide-react';
import { formatIndianCurrency } from '../../utils/billFormatters';

const PAGE_SIZE = 50;

export const SpatialPartsPicker = ({
  parts = [],
  loadParts,
  deviceModel,
  deviceBrand,
  onSelect,
  placeholder = '+ From Inventory...',
  buttonClassName = '',
  className = '',
}) => {
  const [isOpen, setIsOpen] = useState(false);
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [page, setPage] = useState(1);
  const [remoteResult, setRemoteResult] = useState(null);
  const [retry, setRetry] = useState(0);
  const containerRef = useRef(null);
  const searchInputRef = useRef(null);

  useEffect(() => {
    const handler = setTimeout(() => {
      setDebouncedSearch(search);
    }, 300);
    return () => clearTimeout(handler);
  }, [search]);

  useEffect(() => {
    if (!isOpen || !loadParts || search !== debouncedSearch) return;
    let active = true;
    const offset = (page - 1) * PAGE_SIZE;
    loadParts({ search: debouncedSearch.trim(), limit: PAGE_SIZE, offset, deviceModel, deviceBrand })
      .then(result => {
        if (!active) return;
        const rows = result?.parts || (Array.isArray(result) ? result : []);
        setRemoteResult({ search, page, rows, total: result?.total ?? rows.length });
      })
      .catch(() => {
        if (active) setRemoteResult({ search, page, error: true });
      });
    return () => { active = false; };
  }, [isOpen, loadParts, search, debouncedSearch, page, retry, deviceModel, deviceBrand]);

  useEffect(() => {
    const handleClickOutside = (e) => {
      if (containerRef.current && !containerRef.current.contains(e.target)) {
        setIsOpen(false);
      }
    };
    if (isOpen) {
      document.addEventListener('mousedown', handleClickOutside);
    }
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
    };
  }, [isOpen]);

  // Elevate parent card stacking context when open
  useEffect(() => {
    if (isOpen && containerRef.current) {
      const parentCard = containerRef.current.closest('.spatial-card');
      let prevZ = '';
      let prevPos = '';
      if (parentCard) {
        prevZ = parentCard.style.zIndex;
        prevPos = parentCard.style.position;
        parentCard.style.zIndex = '50';
        if (!prevPos || prevPos === 'static') {
          parentCard.style.position = 'relative';
        }
      }

      const focusTimer = setTimeout(() => {
        searchInputRef.current?.focus();
      }, 50);

      return () => {
        clearTimeout(focusTimer);
        if (parentCard) {
          parentCard.style.zIndex = prevZ;
          if (!prevPos || prevPos === 'static') {
            parentCard.style.position = prevPos;
          }
        }
      };
    } else if (!isOpen) {
      setSearch('');
      setDebouncedSearch('');
      setPage(1);
      setRemoteResult(null);
    }
  }, [isOpen]);

  const filteredParts = useMemo(() => {
    if (!debouncedSearch.trim()) return parts;
    const q = debouncedSearch.toLowerCase();
    return parts.filter((p) => {
      const matchName = (p.name || '').toLowerCase().includes(q);
      const matchBrand = (p.brand || '').toLowerCase().includes(q);
      const matchSku = (p.sku || '').toLowerCase().includes(q);
      const matchCompat = [p.compatible_models, p.model_compatibility, p.variant_color, p.variant_quality]
        .join(' ').toLowerCase().includes(q);
      return matchName || matchBrand || matchSku || matchCompat;
    });
  }, [parts, debouncedSearch]);

  const handleSelect = (part) => {
    onSelect?.(part);
    setIsOpen(false);
  };
  const currentResult = remoteResult?.search === search && remoteResult?.page === page ? remoteResult : null;
  const visibleParts = loadParts ? currentResult?.rows || [] : filteredParts;
  const partsCount = loadParts ? currentResult?.total ?? 0 : filteredParts.length;
  const updateSearch = (value) => {
    setSearch(value);
    setPage(1);
    setRemoteResult(null);
  };
  const changePage = (value) => {
    setRemoteResult(null);
    setPage(value);
  };

  return (
    <div className={`relative inline-block ${isOpen ? 'z-50' : 'z-auto'} ${className}`} ref={containerRef}>
      <button
        type="button"
        onClick={() => setIsOpen((prev) => !prev)}
        className={`inline-flex items-center gap-2 px-3 py-1.5 rounded-xl bg-[#0071e3]/10 hover:bg-[#0071e3]/15 text-[#0071e3] dark:bg-[#0a84ff]/15 dark:hover:bg-[#0a84ff]/25 dark:text-[#0a84ff] border border-[#0071e3]/20 dark:border-[#0a84ff]/30 text-xs font-medium transition-all shadow-2xs cursor-pointer select-none active:scale-[0.98] ${buttonClassName}`}
      >
        <Package className="w-3.5 h-3.5 stroke-[2]" />
        <span className="tracking-tight">{placeholder}</span>
        <ChevronDown
          className={`w-3.5 h-3.5 transition-transform duration-150 stroke-[2] ${
            isOpen ? 'rotate-180' : ''
          }`}
        />
      </button>

      {isOpen && (
        <div className="absolute right-0 top-full mt-2 w-80 sm:w-96 bg-[var(--spatial-bg-card)] border border-[var(--spatial-border)] rounded-2xl shadow-xl backdrop-blur-xl z-50 p-2 space-y-2 animate-in fade-in slide-in-from-top-1">
          {/* Header & Search */}
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-[var(--spatial-text-muted)] absolute left-3 top-1/2 -translate-y-1/2 stroke-[2]" />
            <input
              ref={searchInputRef}
              type="text"
              placeholder="Search name, model, color, brand, SKU..."
              value={search}
              onChange={(e) => updateSearch(e.target.value)}
              className="w-full pl-8 pr-7 py-2 text-xs spatial-input rounded-xl text-[var(--spatial-text-title)] placeholder:text-[var(--spatial-text-muted)] focus:outline-none"
            />
            {search && (
              <button
                type="button"
                onClick={() => updateSearch('')}
                className="absolute right-2 top-1/2 -translate-y-1/2 p-0.5 text-[var(--spatial-text-muted)] hover:text-[var(--spatial-text-title)] cursor-pointer"
              >
                <X className="w-3 h-3 stroke-[2]" />
              </button>
            )}
          </div>

          <div className="text-[10px] font-semibold uppercase tracking-wider text-[var(--spatial-text-muted)] px-1 flex items-center justify-between">
            <span>{loadParts ? 'Matching parts' : 'In-Stock Parts'} ({partsCount})</span>
            <Boxes className="w-3 h-3 text-[#0071e3] dark:text-[#0a84ff]" />
          </div>

          {/* Parts List */}
          <div className="max-h-[300px] overflow-y-scroll space-y-1 pr-0.5">
            {loadParts && !currentResult ? (
              <div role="status" className="flex items-center gap-2 p-3 text-xs text-[var(--spatial-text-muted)]">
                <Loader2 aria-hidden="true" className="w-4 h-4 animate-spin" />
                Loading inventory…
              </div>
            ) : currentResult?.error ? (
              <div role="alert" className="p-3 text-xs">
                Unable to load inventory.{' '}
                <button type="button" className="underline" onClick={() => { setRemoteResult(null); setRetry(n => n + 1); }}>Retry</button>
              </div>
            ) : visibleParts.length === 0 ? (
              <div className="py-6 text-center text-xs text-[var(--spatial-text-muted)]">
                No matching parts found in inventory
              </div>
            ) : (
              visibleParts.map((part) => {
                const stockQty = part.stock_quantity ?? part.quantity ?? 0;
                const price = Number(part.selling_price || part.cost_price || 0);

                return (
                  <button
                    key={part.id}
                    type="button"
                    onClick={() => handleSelect(part)}
                    className="w-full text-left p-2.5 rounded-xl hover:bg-[var(--spatial-bg-card-hover)] border border-transparent transition-all flex items-center justify-between gap-3 group cursor-pointer active:scale-[0.985]"
                  >
                    <div className="min-w-0 flex-1">
                      {part.compatibility && (
                        <span className="text-[10px] font-bold text-[var(--spatial-primary)]">
                          {part.compatibility === 'model' ? 'Fits ' + deviceModel : 'Universal'}
                        </span>
                      )}
                      <div className="text-xs font-semibold text-[var(--spatial-text-title)] truncate tracking-tight">
                        {part.name}
                      </div>
                      <div className="text-[11px] break-words text-[var(--spatial-text-body)]">
                        {[part.compatible_models || part.model_compatibility, part.variant_color, part.variant_quality].filter(Boolean).join(' · ')}
                      </div>
                      <div className="flex items-center gap-2 text-[11px] text-[var(--spatial-text-muted)] mt-0.5 font-normal">
                        {part.brand && <span>{part.brand}</span>}
                        {part.sku && <span>• SKU: {part.sku}</span>}
                        <span className={`px-1.5 py-0.2 rounded-md text-[10px] font-medium ${
                          stockQty > 0
                            ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/20'
                            : 'bg-rose-500/10 text-rose-600 dark:text-rose-400 border border-rose-500/20'
                        }`}>
                          Stock: {stockQty}
                        </span>
                      </div>
                    </div>

                    <div className="text-right shrink-0">
                      <div className="font-mono text-xs font-semibold text-emerald-600 dark:text-emerald-400">
                        {formatIndianCurrency(price, true)}
                      </div>
                      <span className="text-[10px] text-[#0071e3] dark:text-[#0a84ff] font-medium group-hover:underline">
                        + Select
                      </span>
                    </div>
                  </button>
                );
              })
            )}
          </div>
          {loadParts && currentResult?.rows && (page > 1 || partsCount > PAGE_SIZE) && (
            <div className="flex items-center justify-between gap-2 px-1 text-xs">
              <button type="button" className="disabled:opacity-40" disabled={page === 1} onClick={() => changePage(page - 1)}>Previous parts</button>
              <span>Page {page}</span>
              <button type="button" className="disabled:opacity-40" disabled={page * PAGE_SIZE >= partsCount} onClick={() => changePage(page + 1)}>Next parts</button>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
