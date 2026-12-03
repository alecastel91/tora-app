import apiService from '../services/api';
import { useLanguage } from '../contexts/LanguageContext';
import { appAlert, appConfirm } from '../utils/dialogs';
import { billingErrorText } from '../utils/errors';
import useBusyAction from './useBusyAction';

/**
 * Settings' billing buttons for a profile: the Stripe portal (card,
 * invoices), cancel at period end and resume. One action at a time; each
 * success says what happened and then calls `after` (the status reload).
 */
export default function useBillingActions(profileId, after) {
  const { t } = useLanguage();
  const [busy, run] = useBusyAction(after);
  const onError = (e) => { appAlert(billingErrorText(e, t, 'premium.billingActionFailed')); return true; };
  const act = (call, doneKey) => run(async () => { await call(profileId); appAlert(t(doneKey)); }, { onError });

  // Only offered on a live subscription, so the server's "nothing renews"
  // answer for gifts is never reached from here.
  const cancel = async () => {
    if (busy || !(await appConfirm(t('premium.cancelSubConfirm')))) return;
    await act((id) => apiService.cancelSubscription(id), 'premium.cancelSubDone');
  };
  // Undo a pending cancel: the plan renews again.
  const resume = () => act((id) => apiService.resumeSubscription(id), 'premium.resumeDone');

  const openPortal = async () => {
    try {
      const res = await apiService.openBillingPortal({ profileId, returnUrl: window.location.href });
      if (res?.url) window.location.assign(res.url);
    } catch (e) {
      onError(e);
    }
  };

  return { busy, cancel, resume, openPortal };
}
