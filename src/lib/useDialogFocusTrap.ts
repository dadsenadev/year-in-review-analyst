import { type RefObject, useEffect } from 'react';

const FOCUSABLE_SELECTOR = [
  'a[href]',
  'button:not([disabled])',
  'textarea:not([disabled])',
  'input:not([disabled])',
  'select:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(', ');

/**
 * Manages accessible dialog focus:
 * - Saves previously focused element and restores it on close
 * - Moves initial focus inside the dialog (preferring `[data-autofocus="true"]`)
 * - Traps Tab / Shift+Tab focus within the dialog
 * - Handles Escape key to close
 * - Locks background page scroll while open
 */
export function useDialogFocusTrap(
  isOpen: boolean,
  containerRef: RefObject<HTMLElement | null>,
  onClose: () => void,
  onExtraKeyDown?: (e: KeyboardEvent) => void
): void {
  useEffect(() => {
    if (!isOpen) return;

    const previousFocused =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const container = containerRef.current;
    if (container) {
      const preferred = container.querySelector<HTMLElement>('[data-autofocus="true"]');
      const firstFocusable =
        preferred ?? container.querySelector<HTMLElement>(FOCUSABLE_SELECTOR) ?? container;
      firstFocusable.focus();
    }

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onClose();
        return;
      }

      if (e.key === 'Tab' && containerRef.current) {
        const focusables = Array.from(
          containerRef.current.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)
        ).filter((el) => el.offsetParent !== null || el === document.activeElement);

        if (focusables.length === 0) {
          e.preventDefault();
          containerRef.current.focus();
          return;
        }

        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        const active = document.activeElement;

        if (e.shiftKey) {
          if (active === first || !containerRef.current.contains(active)) {
            e.preventDefault();
            last.focus();
          }
        } else if (active === last || !containerRef.current.contains(active)) {
          e.preventDefault();
          first.focus();
        }
        return;
      }

      onExtraKeyDown?.(e);
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      document.body.style.overflow = prevOverflow;
      previousFocused?.focus?.();
    };
  }, [isOpen, containerRef, onClose, onExtraKeyDown]);
}
