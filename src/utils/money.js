// Billing currencies and display — frontend mirror of
// tora-backend/src/config/pricing.js. Prices are fixed list prices per
// currency (never FX conversions); the account's currency comes from
// /billing/status (fixed once a Stripe customer exists).

export const CURRENCIES = ['EUR', 'JPY', 'USD'];
export const DEFAULT_CURRENCY = 'USD';
const SYMBOL = { EUR: '€', JPY: '¥', USD: '$' };

/**
 * What a year on Yearly saves against twelve Monthly payments, from the real
 * list prices: never a flat "2 months free" or a % in copy — the App Store
 * price points make the saving differ per plan and currency (USD member
 * $46.89 = 15.0%, EUR member €45.89, JPY exactly two months).
 */
export const yearlySaving = (prices) => Math.round((prices.monthly * 12 - prices.yearly) * 100) / 100;
/** The per-month equivalent of a yearly total. */
export const yearlyPerMonth = (yearlyTotal) => yearlyTotal / 12;

export const normalizeCurrency = (c) => (CURRENCIES.includes(String(c || '').toUpperCase()) ? String(c).toUpperCase() : DEFAULT_CURRENCY);

let moneyLocale = 'en-US';
/**
 * LanguageContext sets this to the app language's dateFormat.locale on every
 * render, so every price follows the app language (PT is pt-BR).
 */
export function setMoneyLocale(locale) {
  moneyLocale = locale || 'en-US';
}

// One formatter per locale + currency: building Intl.NumberFormat is slow and
// the Premium page formats dozens of prices per render.
const formatters = new Map();
function formatterFor(locale, cur) {
  const key = `${locale}|${cur}`;
  if (!formatters.has(key)) {
    const digits = cur === 'JPY' ? 0 : 2;
    formatters.set(key, new Intl.NumberFormat(locale, {
      style: 'currency', currency: cur,
      // In Chinese a bare ¥ reads as yuan: yen prices say JP¥ there.
      currencyDisplay: cur === 'JPY' && locale.startsWith('zh') ? 'symbol' : 'narrowSymbol',
      minimumFractionDigits: digits, maximumFractionDigits: digits,
    }));
  }
  return formatters.get(key);
}

/**
 * Major-unit amount in the app language's conventions: €22.99 (en),
 * 22,99 € (fr/it/es), R$-style spacing (pt-BR), ¥3,980 (JPY never has
 * decimals; halfwidth ¥ in Japanese too, as on the tokushōhō page and in
 * emails; JP¥ in Chinese). `locale` overrides the app language (tests, emails).
 */
export function formatMoney(amount, currency, locale = moneyLocale) {
  const cur = normalizeCurrency(currency);
  const n = Number(amount) || 0;
  try {
    return formatterFor(locale, cur).format(n).replace('\uFFE5', '\u00A5');
  } catch {
    return cur === 'JPY' ? `${SYMBOL.JPY}${Math.round(n).toLocaleString('en-US')}` : `${SYMBOL[cur]}${n.toFixed(2)}`;
  }
}

// Member premium, major units.
export const MEMBER_PRICES = {
  EUR: { monthly: 22.99, yearly: 229.99 },
  JPY: { monthly: 3980, yearly: 39800 },
  USD: { monthly: 25.99, yearly: 264.99 },
};

// Agent plan, major units: one flat price per agent, unlimited artists
// (2026-10-26). Mirrors tora-backend/src/config/pricing.js AGENT.
export const AGENT_PRICES = {
  EUR: { monthly: 56.99, yearly: 559.99 },
  JPY: { monthly: 9180, yearly: 91800 },
  USD: { monthly: 64.99, yearly: 649.99 },
};

// One-off extras, major units.
export const EXTRA_PRICES = {
  likes_5:       { EUR: 2.49, JPY: 400, USD: 2.99 },
  likes_week:    { EUR: 5.99, JPY: 1000, USD: 6.99 },
  connections_1: { EUR: 5.99, JPY: 1000, USD: 6.99 },
  connections_3: { EUR: 13.99, JPY: 2400, USD: 15.99 },
  offers_1:      { EUR: 5.99, JPY: 1000, USD: 6.99 },
  offers_3:      { EUR: 13.99, JPY: 2400, USD: 15.99 },
};
