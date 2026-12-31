import { useLayoutEffect } from 'react';

export function usePortalMenu(open, containerRef, menuRef, setIsOpen, optionCount) {
  // In scrolling modals the menu must escape the panel's overflow and stay on its trigger.
  useLayoutEffect(() => {
    if (!open) return;
    const anchor = containerRef.current;
    const menu = menuRef.current;
    const scroller = anchor.closest('.modal-scrollbar');
    const viewport = window.visualViewport;
    const positionMenu = (event) => {
      if (event?.target instanceof Node && menu.contains(event.target)) return;
      const rect = anchor.getBoundingClientRect();
      const bounds = scroller?.getBoundingClientRect();
      if (bounds && (rect.bottom <= bounds.top || rect.top >= bounds.bottom)) {
        setIsOpen(false);
        return;
      }

      const top = viewport?.offsetTop ?? 0;
      const bottom = top + (viewport?.height ?? window.innerHeight);
      const below = bottom - rect.bottom - 12;
      const above = rect.top - top - 12;
      menu.style.width = `${rect.width}px`;
      menu.style.left = `${rect.left}px`;
      menu.style.maxHeight = '';
      const openAbove = below < menu.offsetHeight && above > below;
      menu.style.maxHeight = `min(15rem, ${Math.max(0, openAbove ? above : below)}px)`;
      menu.style.top = openAbove ? 'auto' : `${rect.bottom + 6}px`;
      menu.style.bottom = openAbove ? `calc(100% - ${rect.top - 6}px)` : 'auto';
    };
    const dismiss = (event) => {
      if (event.key !== 'Escape') return;
      event.stopPropagation();
      setIsOpen(false);
      anchor.querySelector('input, button')?.focus();
    };
    positionMenu();
    window.addEventListener('scroll', positionMenu, true);
    window.addEventListener('resize', positionMenu);
    viewport?.addEventListener('resize', positionMenu);
    viewport?.addEventListener('scroll', positionMenu);
    document.addEventListener('keydown', dismiss, true);
    return () => {
      window.removeEventListener('scroll', positionMenu, true);
      window.removeEventListener('resize', positionMenu);
      viewport?.removeEventListener('resize', positionMenu);
      viewport?.removeEventListener('scroll', positionMenu);
      document.removeEventListener('keydown', dismiss, true);
    };
  }, [open, containerRef, menuRef, setIsOpen, optionCount]);
}
