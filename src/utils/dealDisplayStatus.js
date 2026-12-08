import { summarizeDealPayment } from './paymentSummary.js';
import { DOC_CATEGORY_KEYS } from './documentCategories.js';

// Display statuses in booking-flow order — the status filter lists them
// as they come; the two dead ends sit last and only ever apply to the
// Cancelled tab.
export const DEAL_DISPLAY_STATUSES = ['PENDING', 'NEGOTIATING', 'ACCEPTED', 'CONTRACT SIGNED', 'DOCS SHARED', 'PAID', 'COMPLETED', 'DECLINED', 'CANCELLED'];

/**
 * A booking's card label, derived from the workflow state. Skipped steps do
 * NOT promote the label (only voluntary completion does). Steps count in
 * order: documents shared before the contract is signed or skipped (accepting
 * an offer can seed documents) still read as ACCEPTED. The phone app has the
 * same rule in bookingView.js.
 */
export function getDealDisplayStatus(deal) {
  // Pre-acceptance statuses pass through unchanged.
  if (deal.status === 'PENDING' || deal.status === 'NEGOTIATING' || deal.status === 'DECLINED') {
    return deal.status;
  }
  // The two real end states, recorded rather than inferred (inferring
  // COMPLETED from "fully paid" disagreed with what badges counted).
  if (deal.status === 'CANCELLED') return 'CANCELLED';
  if (deal.status === 'COMPLETED') return 'COMPLETED';
  // Paid in full but not yet closed by hand: the money is settled, the
  // booking is not. It reads as PAID rather than borrowing COMPLETED.
  if (summarizeDealPayment(deal).isFullyConfirmed) return 'PAID';
  const contract = deal.contract || {};
  const contractSigned = contract.status === 'FULLY_SIGNED' && !contract.skipped;
  const contractDone = contract.status === 'FULLY_SIGNED' || !!contract.skipped;
  const docs = deal.sharedDocuments || {};
  if (contractDone && DOC_CATEGORY_KEYS.some((k) => docs[k]?.documentId)) return 'DOCS SHARED';
  if (contractSigned) return 'CONTRACT SIGNED';
  return 'ACCEPTED';
}
