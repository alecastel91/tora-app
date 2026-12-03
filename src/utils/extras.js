// One-off extras catalog — the single frontend copy. Prices live in
// utils/money.js EXTRA_PRICES (per currency); `extraPriceLabel` formats them.
// `kind` groups items for the limit-reached upsells; `roles` restricts
// role-specific items (offers only exist for bookers).
import { EXTRA_PRICES, formatMoney } from './money';
import { effectiveTier } from './subscription';
export const EXTRA_ITEMS = [
  { key: 'likes_5',       labelKey: 'extraLikes5',  kind: 'likes' },
  { key: 'likes_week',    labelKey: 'extraLikesWeek',  kind: 'likes' },
  { key: 'connections_1', labelKey: 'extraConn1',  kind: 'connections' },
  { key: 'connections_3', labelKey: 'extraConn3', kind: 'connections' },
  { key: 'offers_1',      labelKey: 'extraOffer1',  kind: 'offers', roles: ['VENUE', 'PROMOTER'] },
  { key: 'offers_3',      labelKey: 'extraOffer3', kind: 'offers', roles: ['VENUE', 'PROMOTER'] },
];

/** '¥1,000' / '€5.99' / '$6.99' for an extra in the account currency. */
export const extraPriceLabel = (item, currency) => formatMoney(EXTRA_PRICES[item.key]?.[currency] ?? EXTRA_PRICES[item.key]?.USD, currency);

/** "+5 likes €2.00 · …": the extras' labels and prices on one line. */
export const extrasNote = (items, currency, t) => items.map((i) => `${t(`premium.${i.labelKey}`)} ${extraPriceLabel(i, currency)}`).join(' · ');

/**
 * Whether an extra lifts a limit this profile actually has. `available` is
 * /billing/status `extras` ({ likes, connections, offers }) — the server's
 * own EXTRA_NOT_AVAILABLE rule — when the caller has it. Without it, the
 * local mirror of that rule (backend utils/subscription.js getLikeLimit /
 * getConnectionLimit, utils/offerLimit.js): likes and connection requests are
 * unlimited on Yearly; the offer cap only exists for FREE venues and promoters.
 */
function extraApplies(item, profile, available) {
  if (item.roles && !item.roles.includes(profile?.role)) return false;
  if (typeof available?.[item.kind] === 'boolean') return available[item.kind];
  const tier = effectiveTier(profile);
  if (item.kind === 'offers') return tier === 'FREE';
  return tier !== 'YEARLY';
}

/** The extras worth selling to this profile, optionally of one kind. */
export function extrasFor(profile, kind, available) {
  return EXTRA_ITEMS.filter((i) => (!kind || i.kind === kind) && extraApplies(i, profile, available));
}
