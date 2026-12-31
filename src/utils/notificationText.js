import { formatEventDate } from './dates';

/**
 * Render a notification in the viewer's language.
 *
 * The server stores an English `text` (also used for push) plus the structured
 * bits in `relatedData`; the app rebuilds the sentence from a per-type
 * template with the sender's name and those bits. Anything the template
 * cannot express (older rows without the structured field, free-text types)
 * falls back to the stored English text, so nothing ever renders empty.
 */
// The note of a connection request, from the stored text of rows without it in relatedData.
const quoted = (text) => { const m = (text || '').match(/: (?:«([^]*)»|"([^]*)")$/); return m?.[1] || m?.[2] || null; };

export function renderNotificationText(notif, t, locale) {
  const type = notif?.type || '';
  const text = notif?.message || notif?.text || '';
  const name = notif?.sender?.name;
  const rd = notif?.relatedData || {};
  const has = (key) => t(key) !== key; // a missing catalog key returns itself
  const tr = (key, params) => (has(`notifications.types.${key}`) ? t(`notifications.types.${key}`, params) : text);
  const withName = (key, params = {}) => (name ? tr(key, { name, ...params }) : text);

  switch (type) {
    case 'LIKE':
      // The beta welcome "like" carries a custom message — keep it verbatim.
      return /liked your profile$/.test(text) ? withName('LIKE') : text;
    case 'CONNECTION_REQUEST': {
      const message = rd.message || quoted(text);
      return message ? withName('CONNECTION_REQUEST_MESSAGE', { message }) : withName('CONNECTION_REQUEST');
    }
    case 'CONNECTION_ACCEPTED': return withName('CONNECTION_ACCEPTED');
    case 'REPRESENTATION_ACCEPTED': return withName('REPRESENTATION_ACCEPTED');
    case 'REPRESENTATION_CANCELLED': return withName('REPRESENTATION_CANCELLED');
    case 'OFFER_RECEIVED':
      return rd.eventName ? withName('OFFER_RECEIVED_EVENT', { event: rd.eventName }) : withName('OFFER_RECEIVED');
    case 'OFFER_ACCEPTED': return withName('OFFER_ACCEPTED');
    case 'EXTERNAL_OFFER_DELIVERED': return withName('EXTERNAL_OFFER_DELIVERED');
    case 'EXTERNAL_OFFER_EXPIRED': return rd.artistName ? tr('EXTERNAL_OFFER_EXPIRED', { name: rd.artistName }) : text;
    case 'DEAL_DECLINED': return withName('DEAL_DECLINED');
    case 'COUNTER_OFFER': return withName('COUNTER_OFFER');
    case 'CONTRACT_SENT': return withName('CONTRACT_SENT');
    case 'CONTRACT_WITHDRAWN': return withName('CONTRACT_WITHDRAWN');
    case 'DOCUMENT_SHARED': return withName('DOCUMENT_SHARED');
    case 'EVENT_PHOTO_ADDED': return withName('EVENT_PHOTO_ADDED');
    case 'DEAL_CANCELLED': return rd.eventName ? tr('DEAL_CANCELLED', { event: rd.eventName }) : text;
    case 'DEAL_HANDED_TO_AGENT': return rd.eventName ? tr('DEAL_HANDED_TO_AGENT', { name: rd.artistName, event: rd.eventName }) : text;
    case 'DEAL_BACK_TO_ARTIST': return rd.eventName ? tr('DEAL_BACK_TO_ARTIST', { name: rd.agentName, event: rd.eventName }) : text;
    case 'DEAL_AGENT_TOOK_OVER': return rd.eventName ? tr('DEAL_AGENT_TOOK_OVER', { name: rd.agentName, event: rd.eventName }) : text;
    case 'DEAL_COMPLETED': return rd.eventName ? tr('DEAL_COMPLETED', { event: rd.eventName }) : text;
    case 'VENUE_EVENT_REQUEST':
      return rd.date ? withName('VENUE_EVENT_REQUEST', { date: formatEventDate(rd.date, locale) }) : text;
    case 'MESSAGE': {
      const preview = name && text.startsWith(`${name}: `) ? text.slice(name.length + 2) : null;
      return preview ? withName('MESSAGE', { preview }) : text;
    }
    case 'MESSAGE_DOCUMENT': {
      const title = text.split('sent a document: ')[1];
      return title ? withName('MESSAGE_DOCUMENT', { title }) : text;
    }
    case 'POST_COMMENTED': return rd.preview ? withName('POST_COMMENTED', { preview: rd.preview }) : text;
    case 'CONNECTION_POSTED': return rd.preview ? withName('CONNECTION_POSTED', { preview: rd.preview }) : text;
    case 'OFFICIAL_POST': return rd.preview ? tr('OFFICIAL_POST', { preview: rd.preview }) : text;
    case 'TOUR_INTEREST': return withName('TOUR_INTEREST');
    case 'TOUR_PROPOSAL': return withName('TOUR_PROPOSAL');
    case 'TOUR_PROPOSAL_ACCEPTED': return tr('TOUR_PROPOSAL_ACCEPTED');
    case 'TOUR_PROPOSAL_DECLINED': return tr('TOUR_PROPOSAL_DECLINED');
    case 'TRAVEL_ALERT': {
      const place = rd.city || rd.country || rd.zone;
      return place ? withName('TRAVEL_ALERT', { place }) : text;
    }
    case 'VERIFICATION_APPROVED':
      return name && text.startsWith(name) ? withName('VERIFICATION_VOUCHED') : tr('VERIFICATION_APPROVED');
    case 'VERIFICATION_REJECTED': return tr('VERIFICATION_REJECTED');
    case 'VERIFICATION_REVOKED': return tr('VERIFICATION_REVOKED');
    case 'VERIFICATION_VOUCH_REQUEST': return withName('VERIFICATION_VOUCH_REQUEST');
    // The artist's agent changed their profile info, documents or public page.
    case 'AGENT_EDITED_PROFILE': {
      const key = { info: 'AGENT_EDITED_INFO', documents: 'AGENT_EDITED_DOCUMENTS', page: 'AGENT_EDITED_PAGE' }[rd.area];
      return key ? withName(key) : text;
    }
    // A profile an agent built: TORA approved or rejected it, the artist took
    // it over or declined it. The artist's name is in relatedData (a rejected
    // or declined profile no longer exists).
    case 'ARTIST_DRAFT_CLAIMED':
    case 'ARTIST_DRAFT_DECLINED':
    case 'ARTIST_DRAFT_APPROVED':
    case 'ARTIST_DRAFT_REJECTED':
      // emailed: TORA already sent the artist their invitation (approved only).
      return rd.artistName ? tr(type === 'ARTIST_DRAFT_APPROVED' && rd.emailed ? 'ARTIST_DRAFT_APPROVED_EMAILED' : type, { name: rd.artistName }) : text;
    // System notices about a booking abroad (no sender: the place and show carry it).
    case 'TRAVEL_RULE_CHANGED':
      return rd.place && rd.summary ? tr('TRAVEL_RULE_CHANGED', { place: rd.place, summary: rd.summary }) : text;
    case 'TRAVEL_REMINDER':
      return rd.place ? tr('TRAVEL_REMINDER', { place: rd.place, event: rd.event || rd.place }) : text;
    // Booking steps. Older rows carry only the English text: the event and
    // the kind are read back from it, else the text stays as stored.
    case 'CONTRACT_SIGNED': return withName('CONTRACT_SIGNED');
    case 'CONTRACT_FULLY_SIGNED': {
      const event = rd.eventName || text.match(/^Contract fully signed for (.+)$/)?.[1];
      return event ? tr('CONTRACT_FULLY_SIGNED', { event }) : text;
    }
    case 'PAYMENT_RECEIVED': {
      const kind = rd.kind || (/^Full payment/.test(text) ? 'full' : /^Deposit payment/.test(text) ? 'deposit' : null);
      const event = rd.eventName || text.match(/ received for (.+)$/)?.[1];
      return kind && event ? tr(kind === 'full' ? 'PAYMENT_RECEIVED_FULL' : 'PAYMENT_RECEIVED_DEPOSIT', { event }) : text;
    }
    case 'PAYMENT_SETTLED': {
      const outcome = rd.outcome || text.match(/was marked as (settled|waived)$/)?.[1];
      return outcome && rd.eventName ? tr(outcome === 'waived' ? 'PAYMENT_WAIVED' : 'PAYMENT_SETTLED', { event: rd.eventName }) : text;
    }
    case 'VENUE_EVENT_CONFIRMED':
    case 'VENUE_EVENT_DECLINED':
      return rd.date ? withName(type, { date: formatEventDate(rd.date, locale) }) : text;
    case 'TOUR_INTEREST_INVITE':
      if (!rd.artistName || !rd.place) return text;
      return tr(rd.forArtist ? 'TOUR_INTEREST_INVITE_FOR_ARTIST' : 'TOUR_INTEREST_INVITE', { name: rd.artistName, place: rd.place });
    case 'REPRESENTATION_REQUEST': {
      const toArtist = rd.direction ? rd.direction === 'agentToArtist' : /represent you as an agent$/.test(text);
      const toAgent = rd.direction ? rd.direction === 'artistToAgent' : /wants to be represented by you$/.test(text);
      return toArtist ? withName('REPRESENTATION_REQUEST') : toAgent ? withName('REPRESENTATION_REQUEST_ARTIST') : text;
    }
    case 'REFERRAL_REWARD': {
      const amount = rd.amount || text.match(/ a (.+) credit was applied/)?.[1];
      // The friend paid, after the 14-day hold (backend utils/referralReward).
      if (rd.kind === 'paid') return rd.name ? tr('REFERRAL_PAID', { name: rd.name }) : tr('REFERRAL_REWARD_MONTH');
      if (rd.kind === 'month' || /free month of Premium/.test(text)) return tr('REFERRAL_REWARD_MONTH');
      return amount ? tr('REFERRAL_REWARD_CREDIT', { amount }) : text;
    }
    default: return text; // free-text types (TEXT, …)
  }
}
