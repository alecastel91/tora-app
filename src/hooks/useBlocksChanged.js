import { useEffect, useRef } from 'react';

/**
 * Runs `onChange({ userId, profileId, blocked })` after a block or unblock
 * anywhere in the app (utils/blockActions announces it). The latest callback
 * is used, so it can read current state without re-subscribing.
 */
export default function useBlocksChanged(onChange) {
  const ref = useRef(onChange);
  ref.current = onChange;
  useEffect(() => {
    const handler = (e) => ref.current?.(e.detail || {});
    window.addEventListener('tora:blocks-changed', handler);
    return () => window.removeEventListener('tora:blocks-changed', handler);
  }, []);
}

/** True when a list row belongs to the member a block just named. */
export const isBlockedRow = (row, { userId, profileId }) =>
  (!!userId && row.userId === userId) || (!!profileId && row.id === profileId);
