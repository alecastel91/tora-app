/**
 * The profiles whose time zone was never set (a new one starts as UTC) and
 * the browser's own, which they take. Empty in a browser that is on UTC.
 */
export function profilesToZone(profiles, browserZone) {
  if (!browserZone || browserZone === 'UTC') return [];
  return [profiles].flat().filter((p) => p?.id && (!p.timezone || p.timezone === 'UTC'));
}
