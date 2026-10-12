import { useCallback, useRef } from "react";

/**
 * A function whose identity never changes but which always calls the latest
 * version passed in. Lets memoized children keep their props stable while the
 * parent re-renders on every playback frame.
 */
export function useStableCallback<T extends (...args: never[]) => unknown>(fn: T): T {
  const latest = useRef(fn);
  latest.current = fn;
  return useCallback(((...args: Parameters<T>) => latest.current(...args)) as T, []);
}
