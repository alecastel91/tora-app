// The Premium comparison, as data: one row per feature with its value on each
// plan. Both the phone table (App.js) and the desktop plan columns
// (components/desktop/PremiumPlans) render from here.
//
// value: true = included, false = not included, string = translated text.

const CHECK = true;
const NO = false;

export function premiumFeatureRows(user, t) {
  const role = user?.role;
  const artistSide = role === 'ARTIST' || role === 'AGENT';
  const bookerSide = role === 'PROMOTER' || role === 'VENUE';
  const rows = [
    { key: 'searchVisibility', free: t('premium.usersCity'), monthly: t('premium.global'), yearly: t('premium.global') },
    { key: 'professionalDashboard', free: t('premium.preview'), monthly: CHECK, yearly: CHECK },
    artistSide && { key: 'updateTravelSchedule', free: NO, monthly: CHECK, yearly: CHECK },
    { key: 'calendarMatching', free: NO, monthly: CHECK, yearly: CHECK },
    { key: 'tourKickstarter', free: NO, monthly: CHECK, yearly: CHECK },
    bookerSide && { key: 'artistTravelAlerts', free: NO, monthly: NO, yearly: CHECK },
    { key: 'calendarPrivacy', free: NO, monthly: NO, yearly: CHECK },
    artistSide && { key: 'feePrivacy', free: NO, monthly: NO, yearly: CHECK },
    artistSide && { key: 'aiInvoices', free: NO, monthly: NO, yearly: CHECK },
    artistSide && { key: 'aiContracts', free: NO, monthly: NO, yearly: CHECK },
    { key: 'messaging', free: CHECK, monthly: CHECK, yearly: CHECK },
    { key: 'fillWithClaude', free: t('premium.perProfile', { n: 3 }), monthly: t('premium.perDayMonthCap', { d: 3, m: 30 }), yearly: t('premium.unlimited') },
    { key: 'prioritySearch', free: NO, monthly: NO, yearly: CHECK },
    { key: 'sendLikes', free: t('premium.perDay', { n: 2 }), monthly: t('premium.perDay', { n: 5 }), yearly: t('premium.unlimited') },
    { key: 'sendOffers', free: t('premium.perMonth', { n: 3 }), monthly: t('premium.unlimited'), yearly: t('premium.unlimited') },
    { key: 'connectionRequests', free: t('premium.perMonth', { n: 3 }), monthly: t('premium.perMonth', { n: 10 }), yearly: t('premium.unlimited') },
  ];
  return rows.filter(Boolean);
}
