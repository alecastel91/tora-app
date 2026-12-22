// Role → canonical avatar gradient class (styles/App.css .avatar-*).
// Single source for the mapping — it was previously copy-pasted per screen.
export function getAvatarClass(role) {
  const roleClass = {
    ARTIST: 'avatar-artist',
    VENUE: 'avatar-venue',
    PROMOTER: 'avatar-promoter',
    AGENT: 'avatar-agent',
  };
  return roleClass[role] || 'avatar-artist';
}

// Canonical role colors as JS values, for canvas/inline-style consumers that
// can't read the --color-role-* CSS tokens. Keep in sync with
// styles/variables.css and tora-theme.css.
/** One profile per role per account — so an account holds at most ROLES.length profiles. */
/** Outline pill colours for a role, from the --color-role-* theme tokens. */
export const roleChipClass = (role) => ({
  ARTIST: 'border-role-artist/50 text-role-artist',
  VENUE: 'border-role-venue/50 text-role-venue',
  PROMOTER: 'border-role-promoter/50 text-role-promoter',
  AGENT: 'border-role-agent/50 text-role-agent',
}[role] || 'border-white/30 text-white/70');

export const ROLES = ['ARTIST', 'PROMOTER', 'VENUE', 'AGENT'];

export const ROLE_COLOR = {
  ARTIST: '#667EEA',
  AGENT: '#43E97B',
  PROMOTER: '#FFC107',
  VENUE: '#F5576C',
};

// i18n keys for role display labels — render with t(roleLabelKey(role)) and
// fall back to the raw role string for unknown values.
export const ROLE_LABEL_KEYS = {
  ARTIST: 'search.roleArtist',
  VENUE: 'search.roleVenue',
  PROMOTER: 'search.rolePromoter',
  AGENT: 'search.roleAgent',
  // Not a role: a promoter of kind RADIO, offered as one in Discovery.
  RADIO: 'search.roleRadio',
};

/** A radio station: a promoter of kind RADIO. */
export const isRadio = (p) => p?.role === 'PROMOTER' && p?.promoterKind === 'RADIO';

/** Shows sets and releases: an artist, or a promoter, radio or venue with its own podcast or label. */
export const hasMusic = (p) => ['ARTIST', 'PROMOTER', 'VENUE'].includes(p?.role);

/** Nights a promoter (as a person) runs, or a radio's shows. A party brand IS the night: none. */
export const hasNights = (p) => p?.role === 'PROMOTER' && ['PERSON', 'RADIO'].includes(p?.promoterKind);
const NIGHT_KEYS = { title: 'artistPage.nights', yours: 'artistPage.nightsYouRun', hint: 'artistPage.nightsHint', name: 'artistPage.nightName', place: 'artistPage.nightVenue', add: 'artistPage.addNight' };
const SHOW_KEYS = { title: 'artistPage.shows', yours: 'artistPage.yourShows', hint: 'artistPage.showsHint', name: 'artistPage.showName', place: 'artistPage.showPlace', add: 'artistPage.addShow' };
/** The i18n keys that list reads with: shows for a radio, nights for a promoter. */
export const nightsWording = (p) => (isRadio(p) ? SHOW_KEYS : NIGHT_KEYS);

/** Books artists: a promoter (radio stations included) or a venue (server: routes/externalOffers ownBooker). */
export const isBooker = (p) => ['PROMOTER', 'VENUE'].includes(p?.role);

/** A promoter's kinds, as offered in Add a role and Edit Profile. */
export const PROMOTER_KIND_KEYS = { PERSON: 'artistPage.promoterPerson', BRAND: 'artistPage.promoterBrand', RADIO: 'artistPage.promoterRadio' };

/** `promoterKind` (optional): a promoter of kind RADIO reads "Radio station". */
export function roleLabel(role, t, promoterKind) {
  const key = ROLE_LABEL_KEYS[isRadio({ role, promoterKind }) ? 'RADIO' : role];
  return key ? t(key) : role;
}

/** A profile's role as shown on it: a promoter of kind RADIO reads "Radio station". */
export const profileRoleLabel = (profile, t) => roleLabel(profile?.role, t, profile?.promoterKind);
