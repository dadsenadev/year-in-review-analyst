import { useEffect, useState } from 'react';

/**
 * Returns a debounced copy of `value` after `delayMs` of inactivity.
 * Keeps local input/slider interactions responsive while preventing render/storage thrashing.
 */
export function useDebouncedValue<T>(value: T, delayMs: number): T {
  const [debounced, setDebounced] = useState<T>(value);

  useEffect(() => {
    const timer = window.setTimeout(() => setDebounced(value), delayMs);
    return () => window.clearTimeout(timer);
  }, [value, delayMs]);

  return debounced;
}
