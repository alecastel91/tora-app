import { isPaidAgent } from './agentTiers';

/**
 * Premium gate shared by feature surfaces. Personal roles unlock via
 * subscriptionTier (TRIAL only while it hasn't expired); agents unlock via
 * the Agent plan, or a member plan on the same account.
 */
/**
 * Admin-operated (comp) profiles are seeded as YEARLY so feature gates open
 * for them, but they never pay. Billing surfaces (Premium page, seat picker)
 * read the tier through here so a comp account is shown the public prices.
 */
/**
 * Open the Premium screen from anywhere (App.js listens for this event).
 * With a plan ('monthly' | 'yearly') the checkout for it opens straight away.
 * Also used directly as an onClick handler, so a click event is not a plan.
 */
export const openPremium = (plan) => window.dispatchEvent(new CustomEvent('tora:open-premium', { detail: typeof plan === 'string' ? { plan } : {} }));

export const isCompAccount = (user) => !!user?.isAdminOperated;
export const billingTier = (user) => (isCompAccount(user) ? 'FREE' : (user?.subscriptionTier || 'FREE'));

/**
 * The tier the server enforces right now: an ended trial or plan counts as
 * FREE, the official account as YEARLY. Mirrors backend
 * utils/subscription.js#getCurrentTier.
 */
export function effectiveTier(profile) {
  if (!profile) return 'FREE';
  if (profile.isOfficial) return 'YEARLY';
  const tier = profile.subscriptionTier || 'FREE';
  if (tier === 'TRIAL') return profile.trialEndDate && new Date(profile.trialEndDate) < new Date() ? 'FREE' : 'TRIAL';
  if (['MONTHLY', 'YEARLY'].includes(tier) && profile.subscriptionEndDate && new Date(profile.subscriptionEndDate) < new Date()) return 'FREE';
  return tier;
}

/**
 * Which name the search lock note gives the member's plan. The 48h trial no
 * longer exists, so a legacy TRIAL row is named like Free (the gates above
 * still honour it; only the wording is gone).
 */
export const searchTierNameKey = () => 'search.freeTierName';

/**
 * A tier's display name in the app language (never the raw FREE/MONTHLY).
 * Pass the tier the server enforces: a legacy TRIAL it still honours keeps
 * its name (an ended one arrives as FREE), so the label matches the gates.
 */
export const planLabel = (t, tier) => t(`premium.${({ MONTHLY: 'monthly', YEARLY: 'yearly', TRIAL: 'trial' })[tier] || 'free'}`);

/** A plan the account pays for: on the web (Stripe) or on the iPhone (App Store). */
const paysForPlan = (accountUser) => !!(accountUser?.hasStripeSubscription || accountUser?.hasAppStoreSubscription);

/**
 * A paid tier with no paid plan behind it: the founders' gifted
 * months and other gifts. Nothing renews, so the Premium page offers to keep
 * Premium afterwards (card saved now, first charge when the gift ends)
 * instead of treating the gift as a running plan. Comp accounts are excluded:
 * billing surfaces already show them as FREE.
 */
function isGiftPlan(profile, accountUser) {
  if (!profile || isCompAccount(profile) || paysForPlan(accountUser)) return false;
  return ['MONTHLY', 'YEARLY'].includes(effectiveTier(profile));
}

/**
 * The plan the Premium page marks as running. Once /billing/status has
 * answered: the live Stripe subscription's real interval, else 'FREE' —
 * gifts, lapsed tiers and comp accounts have nothing running. (A gift keeps
 * the profile on YEARLY while the card saved during it may be Monthly, so the
 * profile tier is not the plan.) Before it answers, or from an older server
 * (status.legacy), the profile tier read the same way.
 */
export function runningPlanTier(profile, accountUser, status) {
  if (status && !status.legacy) {
    if (!status.live) return 'FREE';
    if (status.interval === 'year') return 'YEARLY';
    if (status.interval === 'month') return 'MONTHLY';
  }
  if (isCompAccount(profile) || isGiftPlan(profile, accountUser)) return 'FREE';
  return effectiveTier(profile);
}

/**
 * A gift the member can keep by adding a card now ({ endsAt }, endsAt null
 * when the server knows no date), else null. /billing/status giftEndsAt
 * when it has answered; isGiftPlan before that.
 */
export function giftToKeep(profile, accountUser, status) {
  if (status && 'giftEndsAt' in status) return status.giftEndsAt ? { endsAt: status.giftEndsAt } : null;
  return isGiftPlan(profile, accountUser) ? { endsAt: profile.subscriptionEndDate || null } : null;
}

/**
 * /billing/status in one shape, whatever server answered. An older one sends
 * no `live` / `hasBillingAccount` / `chargeKind`: a subscription id stands in
 * for the first two, and a trialing subscription with a first charge reads as
 * 'trial'. `legacy` marks that server: its /subscribe executes a plan change
 * on the first call (no quote step), so the checkout must not call it early.
 */
export function normalizeBillingStatus(raw) {
  if (!raw) return raw;
  const legacy = typeof raw.live !== 'boolean';
  return {
    ...raw,
    legacy,
    live: legacy ? !!raw.hasStripe : raw.live,
    hasBillingAccount: raw.hasBillingAccount ?? !!raw.hasStripe,
    chargeKind: raw.chargeKind ?? (raw.status === 'trialing' && raw.firstChargeDate ? 'trial' : null),
  };
}

export function isPremiumViewer(user) {
  if (!user) return false;
  // Agents unlock via a paid member subscription (MONTHLY/YEARLY).
  if (user.role === 'AGENT' && isPaidAgent(user)) return true;
  // effectiveTier: an ended trial or plan reads as FREE, as on the server,
  // even when the app has been open since before it ended.
  return ['TRIAL', 'MONTHLY', 'YEARLY'].includes(effectiveTier(user));
}

/**
 * Yearly-exclusive features (tour fee privacy, calendar privacy, travel
 * alerts, priority placement). Agents qualify via the Agent plan, monthly
 * or yearly.
 * Mirrors backend utils/subscription.js#isYearlyTier.
 */
export function isYearlyViewer(user) {
  if (!user) return false;
  if (user.role === 'AGENT' && isPaidAgent(user)) return true;
  return effectiveTier(user) === 'YEARLY';
}

/**
 * What a profile's plan allows, for the usage rows in Settings: likes per day
 * and connection requests per month (Infinity = no limit). A bought week of
 * unlimited likes counts as no limit until it ends. Bought connection requests
 * add to the month: the server counts a spent one as one more sent and takes
 * it off extraConnections, so past the plan's number the total is what was
 * sent plus what is left.
 * Mirrors backend utils/subscription.js (getLikeLimit, getConnectionLimit).
 */
const USAGE_LIMITS = {
  likes: { MONTHLY: 5, YEARLY: Infinity, other: 2 },
  connections: { MONTHLY: 10, YEARLY: Infinity, other: 3 },
};
const planLimit = (kind, profile) => USAGE_LIMITS[kind][profile?.subscriptionTier] ?? USAGE_LIMITS[kind].other;

export const likeAllowance = (profile) => (
  new Date(profile?.unlimitedLikesUntil || 0) > new Date() ? Infinity : planLimit('likes', profile)
);
export const connectionAllowance = (profile) => {
  const plan = planLimit('connections', profile);
  if (plan === Infinity) return Infinity;
  return Math.max(plan, profile?.connectionsSentThisMonth || 0) + (profile?.extraConnections || 0);
};

/**
 * One paid plan per account (Stripe or the App Store). 'agent' = the Agent plan (marker 1 on the agent
 * profile); 'membership' = a paid, non-comp member plan; null = nothing paid
 * (gifted tiers have no paid plan behind them and report null too).
 */
export function accountPlan(profiles = [], accountUser) {
  const agentProfile = profiles.find((p) => p.role === 'AGENT') || null;
  if (!paysForPlan(accountUser)) return { kind: null };
  if (agentProfile && agentProfile.agentSeats > 0) return { kind: 'agent' };
  const paid = profiles.some((p) => !isCompAccount(p) && ['MONTHLY', 'YEARLY'].includes(p.subscriptionTier));
  return { kind: paid ? 'membership' : null };
}
