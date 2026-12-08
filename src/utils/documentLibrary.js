// A profile's document library (Manage → Documents): artists keep categories,
// promoters and venues one flat `general` list. It changes one document at a
// time (POST /profiles/:id/library): the server applies each change to the
// library it holds, so a document added meanwhile (another tab, the artist's
// agent) is never dropped, and answers with the library it kept.
import apiService from '../services/api';

const LIBRARY_KEYS = ['pressKit', 'technicalRider', 'hospitalityRider', 'contracts'];

/** The library as the Manage screens hold it: an array (flat) or { category: [] }. */
export const libraryFromProfile = (profile, flat) => (flat
  ? (profile?.documents?.general || [])
  : Object.fromEntries(LIBRARY_KEYS.map((k) => [k, profile?.documents?.[k] || []])));

// Reads and changes leave one at a time, in the order they were made, so
// the last answer a screen receives is also the newest library.
let queue = Promise.resolve();
const inTurn = (call) => {
  const answer = queue.then(call);
  queue = answer.catch(() => {});
  return answer;
};

/** The library the server holds now (after any change still on its way). */
export const readLibrary = (profileId, flat) => inTurn(() => apiService.getProfile(profileId)).then((p) => libraryFromProfile(p, flat));

/** Why a change was refused, in the member's language; null for anything else. */
export function libraryErrorText(error, t) {
  const code = error?.response?.data?.code;
  if (code === 'DOCUMENT_NOT_FOUND') return t('docs.goneMeanwhile');
  if (code === 'LIBRARY_FULL') return t('docs.libraryFull');
  return null;
}

/**
 * The change the add/edit document modal asks for: a rename of `editing`
 * (title only, same file), or a new or replacing file (`put`).
 */
export const libraryChangeFor = (category, editing, { title, type, storagePath, fileSize }) => ({
  category,
  ...(type === 'rename'
    ? { rename: { id: editing.id, title } }
    : { put: { id: editing?.id, title, type, storagePath, fileSize } }),
});

/**
 * One change, answered with the library the server kept: `{ category, put }`
 * adds a document, or replaces the one with `put.id`; `{ category, rename:
 * { id, title } }` changes a title and keeps the file; `{ category, removeId }`
 * removes one. A flat library has the single category `general`.
 */
export function changeLibrary(profileId, flat, change) {
  return inTurn(() => apiService.changeLibrary(profileId, flat ? { ...change, category: 'general' } : change))
    .then((res) => libraryFromProfile(res, flat));
}
