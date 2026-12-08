// The artist's agent edits the artist's profile in the member's own screens
// (editor, Fill with Claude, public page): hints that say "you"/"your" read
// about "the artist" instead. One map from the member's key to the agent's.
const AGENT_WORDING = {
  'fill.buttonHint': 'manageArtist.editor.fillHint',
  'fill.limitFree': 'manageArtist.editor.fillLimitFree',
  'fill.linksHint': 'manageArtist.editor.fillLinksHint',
  'fill.apply': 'manageArtist.editor.fillApply',
  'editProfile.profilePhotoHint': 'manageArtist.editor.photoHint',
  'editProfile.yourNamePlaceholder': 'manageArtist.artistName',
  'artistPage.pronounsHint': 'manageArtist.editor.pronounsHint',
  'artistPage.fullBioHint': 'manageArtist.editor.fullBioHint',
  'artistPage.howYouPlay': 'manageArtist.editor.playStyle',
  'artistPage.howYouPlayHint': 'manageArtist.editor.playStyleHint',
  'artistPage.labelPlaceholder': 'manageArtist.editor.labelPlaceholder',
  'editProfile.tapGenres': 'manageArtist.editor.tapGenres',
  'editProfile.soundcloudHint': 'manageArtist.editor.soundcloudHint',
  'editProfile.spotifyHint': 'manageArtist.editor.spotifyHint',
  'editProfile.pastHighlightsHint': 'manageArtist.editor.highlightsHint',
  'artistPage.publish': 'manageArtist.editor.publish',
  'artistPage.publishHint': 'manageArtist.editor.publishHint',
  'artistPage.publishNeedsVerification': 'manageArtist.editor.publishNeedsVerification',
  'artistPage.yourLink': 'manageArtist.editor.pageLink',
  'artistPage.yourLinkHint': 'manageArtist.editor.pageLinkHint',
  'artistPage.pressKitHint': 'manageArtist.editor.pressKitHint',
  'artistPage.slugTooSoon': 'manageArtist.editor.slugTooSoon',
};

/** `t` as the agent reads it when `managed`, else `t` itself. */
export const agentWording = (t, managed) => (managed ? (key, params) => t(AGENT_WORDING[key] || key, params) : t);
