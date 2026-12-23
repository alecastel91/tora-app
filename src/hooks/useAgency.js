import { useCallback, useEffect, useState } from 'react';
import apiService from '../services/api';
import { pendingOf } from '../utils/agency';

/**
 * Agency state: null while loading, then the /organisations/me payload, or
 * { failed } when it never loaded. With nothing to join, `blocked` is the
 * agency TORA matched but this agent may not ask yet, with the reason
 * (requestBlocker). `verifyStatus`: a new badge can change the answer.
 */
export default function useAgency(enabled, verifyStatus) {
  const [data, setData] = useState(null);
  const reload = useCallback(async () => {
    // A failed refresh keeps what was loaded: "no agency" is an answer only the server gives.
    try {
      const d = await apiService.getOrganisation();
      const alone = d.hasAgentProfile && !d.organisation && !d.invite && !d.request && !d.suggestion;
      const match = alone ? await apiService.suggestOrganisation().then((r) => r.suggestion, () => null) : null;
      setData({ ...d, blocked: match?.requestBlocker ? match : null });
    } catch { setData((d) => (d && !d.failed ? d : { failed: true })); }
  }, []);
  useEffect(() => { if (enabled) reload(); }, [enabled, reload, verifyStatus]);
  return [data, reload];
}

/** Why the matched agency can't be asked to join, in the member's language. */
export const agencyBlockerText = (s, t) => t(`agency.blocker.${s.requestBlocker}`, { agency: s.name, domain: (s.agencyDomains || []).join(', ') });

/** Agency items that need this agent, as Actions Required rows: an invite to answer, requests to approve. */
export const agencyActionRows = (data, t) => {
  const org = data?.organisation;
  const requests = pendingOf(org, 'REQUESTED').length;
  return [
    data?.invite && { id: 'agency-invite', title: t('agency.invitedYou', { agency: data.invite.name }) },
    requests > 0 && { id: 'agency-requests', title: t('agency.actionRequests', { n: requests, agency: org.name }) },
  ].filter(Boolean);
};
