// A contract modification request: since 2026-12 the raw comment with
// data.kind 'contractModification'; older ones carry this English prefix in
// the text itself. Shared by the chat bubble and the inbox preview (and the
// phone, via sync-shared).
const LEGACY_PREFIX = 'Contract Modification Request: ';

/** → { text, isMod }: the comment without any legacy prefix, and whether it is a request. */
export function readContractModification(msg) {
  const text = typeof msg?.text === 'string' ? msg.text : '';
  if (text.startsWith(LEGACY_PREFIX)) return { text: text.slice(LEGACY_PREFIX.length), isMod: true };
  return { text, isMod: msg?.data?.kind === 'contractModification' };
}
