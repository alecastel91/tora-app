import { useEffect, useState } from 'react';
import apiService from '../services/api';
import useBlocksChanged, { isBlockedRow } from './useBlocksChanged';

// "Suggested for you": recommendations for the active profile, refetched on
// profile switch. Search shows them on its empty state (phone and desktop).
// A block made elsewhere drops the person from the strip straight away.
export default function useProfileSuggestions(profileId) {
  const [profiles, setProfiles] = useState([]);
  useEffect(() => {
    let cancelled = false;
    setProfiles([]);
    if (!profileId) return undefined;
    apiService.getProfileSuggestions(profileId)
      .then((d) => { if (!cancelled) setProfiles(d.profiles || []); })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [profileId]);
  useBlocksChanged((change) => {
    if (change.blocked) setProfiles((rows) => rows.filter((p) => !isBlockedRow(p, change)));
  });
  return profiles;
}
