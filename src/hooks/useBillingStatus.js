import { useCallback, useEffect, useRef, useState } from 'react';
import apiService from '../services/api';

/**
 * /billing/status for a profile, fetched whenever `enabled` turns on or the
 * profile / interval changes. `interval` ('month' | 'year') asks for the
 * offer or plan-change quote at that interval (the checkout's pre-quote).
 * `load` is 'loading' | 'ok' | 'error' and `status` is null until 'ok', so
 * nothing is shown as known before it is. Only the latest request may land:
 * a profile switch mid-request never shows the previous profile's answer.
 * `reset`: forget the answer when disabled, so the next enable starts from
 * 'loading' instead of rendering one frame with the previous answer.
 */
export default function useBillingStatus(profileId, { enabled = true, interval, reset = false } = {}) {
  const [state, setState] = useState({ load: 'loading', data: null });
  const reqRef = useRef(0);
  const reload = useCallback(() => {
    if (!profileId) return;
    const req = ++reqRef.current;
    setState({ load: 'loading', data: null });
    apiService.getBillingStatus(profileId, interval)
      .then((data) => { if (req === reqRef.current) setState({ load: 'ok', data }); })
      .catch(() => { if (req === reqRef.current) setState({ load: 'error', data: null }); });
  }, [profileId, interval]);
  useEffect(() => {
    if (enabled) { reload(); return; }
    reqRef.current += 1; // closed: an answer still in flight is dropped
    if (reset) setState({ load: 'loading', data: null });
  }, [enabled, reload, reset]);
  return { status: state.load === 'ok' ? state.data : null, load: state.load, reload };
}
