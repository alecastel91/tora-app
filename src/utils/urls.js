// Helpers for constructing backend URLs that need auth query params.
// Used by <a href> + <img src> targets where we can't send custom
// Authorization headers — the auth middleware accepts `?token=` and
// `?profileId=` as a fallback for those navigation cases.

function backendBaseUrl() {
  const apiUrl = import.meta.env.VITE_API_URL || 'http://localhost:5002/api';
  return apiUrl.replace(/\/api$/, '');
}

/**
 * Convert a backend URL into a fully-qualified, authed URL. Handles:
 *   - relative `/api/...` paths → prepend current backend base + add auth
 *   - absolute backend URLs (any host: localhost / alessandro.local / railway)
 *     whose path includes `/api/` → rewrite onto current backend base + add auth
 *   - external absolute URLs (e.g. Supabase signed URLs) → leave unchanged
 *   - URLs already carrying `?token=` → leave unchanged
 *
 * Rewriting the origin makes legacy values portable: a documentUrl stored
 * with `http://localhost:5002` opens correctly when the env now points at
 * `http://alessandro.local:5002` (or production).
 */
export function getAuthedBackendUrl(url, profileId, dealId) {
  if (!url) return '';
  const base = backendBaseUrl();
  const token = localStorage.getItem('token');

  if (/[?&]token=/.test(url)) return url;

  // dealId lets /api/contracts/files check one deal instead of scanning every
  // deal's JSONB (F4-03). Purely an optimization hint — the backend re-verifies
  // the caller is a party, so a wrong dealId can't widen access.
  const dealParam = dealId ? `&dealId=${dealId}` : '';

  const isAbsolute = url.startsWith('http://') || url.startsWith('https://');
  if (isAbsolute) {
    let parsed;
    try { parsed = new URL(url); } catch { return url; }
    if (!parsed.pathname.startsWith('/api/')) return url; // external
    const pathAndQuery = parsed.pathname + parsed.search;
    const separator = pathAndQuery.includes('?') ? '&' : '?';
    return `${base}${pathAndQuery}${separator}profileId=${profileId}&token=${token}${dealParam}`;
  }

  const separator = url.includes('?') ? '&' : '?';
  return `${base}${url}${separator}profileId=${profileId}&token=${token}${dealParam}`;
}

// Backend-proxied files (uploads, contract files) need to open in the
// in-app PdfViewer with auth on the URL. External links (Drive, Dropbox)
// can open in a new tab as-is.
export function isBackendFileUrl(doc) {
  if (!doc?.url) return false;
  return doc.type === 'upload' || doc.url.startsWith('/api/') || doc.url.includes('/api/contracts/files/');
}

/** Proofs and attachments: PDF by declared type or extension, otherwise treated as an image. */
export const isPdfFile = (meta) => meta?.contentType === 'application/pdf'
  || /\.pdf$/i.test(meta?.originalName || meta?.title || '');

/**
 * Compose `/api/deals/:dealId/payment-proof` with type + optional history index.
 */
export function buildPaymentProofUrl(dealId, profileId, type, index = null) {
  const idx = index !== null && index !== undefined ? `&index=${index}` : '';
  return `${backendBaseUrl()}/api/deals/${dealId}/payment-proof?type=${type}&profileId=${profileId}&token=${localStorage.getItem('token')}${idx}`;
}

const hasStoredContractUrl = (c) => Boolean(c?.documentUrl && c.documentUrl !== 'N/A');

/** Whether a deal's contract has a file to open. */
export const hasContractFile = (deal) => hasStoredContractUrl(deal?.contract) || Boolean(deal?.contract?.documentId);

/**
 * Authed viewer URL for a deal's contract file, or null when the contract
 * has no file. The deal id lets the file endpoint check this deal only (F4-03).
 */
export function contractFileUrl(deal, profileId) {
  const c = deal?.contract;
  if (hasStoredContractUrl(c)) return getAuthedBackendUrl(c.documentUrl, profileId, deal.id);
  if (c?.documentId) return getAuthedBackendUrl(`/api/contracts/view/${c.documentId}`, profileId);
  return null;
}

/**
 * A profile's Resident Advisor page, or null. The stored value is a link
 * (with or without https://) or, for an artist, their name: "DNG (1)" ->
 * https://ra.co/dj/dng-1. A name alone from anyone else gives no link: /dj/
 * would open an artist of the same name.
 */
export function raProfileUrl(profile) {
  const value = String(profile?.residentAdvisor || '').trim();
  if (!value) return null;
  if (/^https?:\/\//i.test(value) || /^([a-z]+\.)?(ra\.co|residentadvisor\.net)\//i.test(value)) return safeHttpUrl(value);
  if (profile.role !== 'ARTIST') return null;
  const slug = value
    .toLowerCase()
    .replace(/\s+\(([^)]+)\)/g, '-$1')
    .replace(/\s+/g, '')
    .replace(/--+/g, '-')
    .replace(/^-|-$/g, '');
  return `https://ra.co/dj/${slug}`;
}

/**
 * A stored Instagram value as the profile's URL: a handle, "@handle" or a full
 * instagram.com link all give the same address. Null when what is left is not
 * a handle (spaces, other characters), so no link is shown instead of a broken
 * one. Same reading as the backend's normalizeInstagramHandle.
 */
export function instagramUrl(instagram) {
  const handle = String(instagram || '').trim()
    .replace(/^(https?:\/\/)?(www\.)?instagram\.com\//i, '')
    .replace(/^@/, '')
    .split(/[/?#]/)[0];
  return /^[a-z0-9._]{1,30}$/i.test(handle) ? `https://instagram.com/${handle}` : null;
}

/**
 * A member-typed link as a safe href: http(s) only, a bare "name.bandcamp.com"
 * gets https:// in front, anything else (javascript:, data:) is null.
 */
export function safeHttpUrl(value) {
  const raw = String(value || '').trim();
  if (!raw) return null;
  try {
    const u = new URL(/^[a-z][a-z0-9+.-]*:/i.test(raw) ? raw : `https://${raw}`);
    return u.protocol === 'https:' || u.protocol === 'http:' ? u.toString() : null;
  } catch {
    return null;
  }
}
