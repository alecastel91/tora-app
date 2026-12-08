import { useCallback, useEffect, useRef, useState } from 'react';
import apiService from '../services/api';

/**
 * GET /calendar/:profileId — the subscribe link + imports — owned once per
 * screen and handed to the renderers (CalendarLinkCard, the imports list),
 * so a change made in one of them is seen by the others after `reload()`.
 * `data` is null until the first load. A failed load sets `error` and drops
 * `data`: read as "not enabled", it offered Enable, which rotates a live
 * link; kept after a reset, it showed the link that had just been replaced.
 */
export default function useCalendarSettings(profileId) {
  const [data, setData] = useState(null);
  const [error, setError] = useState(false);
  const seq = useRef(0); // only the newest request may answer (profile switch)
  const reload = useCallback(async () => {
    if (!profileId) return;
    const n = ++seq.current;
    try {
      const next = await apiService.getCalendarSettings(profileId);
      if (n !== seq.current) return;
      setData(next);
      setError(false);
    } catch {
      if (n !== seq.current) return;
      setData(null);
      setError(true);
    }
  }, [profileId]);
  useEffect(() => { seq.current += 1; setData(null); setError(false); reload(); }, [reload]);
  return { data, error, reload };
}
