import React from 'react';
import { TrendingUpIcon, EyeIcon, SearchIcon, UserIcon } from '../../utils/icons';
import { roleLabel, profileRoleLabel } from '../../utils/roles';
import { useLanguage } from '../../contexts/LanguageContext';

/**
 * Manage > Insights, the viewer part (backend services/profileReach).
 * Premium: who viewed (roles and places, never names), where the views came
 * from, how often the profile showed up in search, who came back without
 * getting in touch, and the comparison with similar profiles. Free: how many
 * members viewed, and the way to Premium.
 */

const ROLES = ['ARTIST', 'AGENT', 'PROMOTER', 'VENUE'];
// Server source key → label key ('other' = opened before sources were recorded).
const SOURCE_LABELS = { search: 'nav.search', tour: 'nav.tour', feed: 'nav.news', chat: 'nav.messages', network: 'manage.sourceNetwork', other: 'manage.sourceOther' };
const FUNNEL = ['views', 'likes', 'connections', 'offers'];
const FUNNEL_LABELS = { views: 'manage.reachViews', likes: 'manage.reachLikes', connections: 'manage.reachConnections', offers: 'manage.reachOffers' };

const Section = ({ icon, title, children }) => {
  const { t } = useLanguage();
  return (
    <div className="dashboard-section">
      <h3>{icon} {title} <span className="text-[10px] font-tech uppercase tracking-[0.15em] text-white/35">· {t('manage.last30')}</span></h3>
      {children}
    </div>
  );
};

// One labelled bar per row, longest first. `valueText` formats the number on the right.
export const Bars = ({ rows, labelClass = 'w-24', valueClass = 'w-10', valueText = (r) => r.value }) => {
  const max = Math.max(...rows.map((r) => r.value), 1);
  return (
    <div className="mt-3 flex flex-col gap-2.5">
      {rows.map((r) => (
        <div key={r.key} className="flex items-center gap-3">
          <span className={`${labelClass} shrink-0 truncate text-xs text-white/70`}>{r.label}</span>
          <div className="h-2 flex-1 overflow-hidden rounded-full bg-white/[0.06]">
            <div className="h-full rounded-full" style={{ width: `${(r.value / max) * 100}%`, background: 'linear-gradient(to right, rgba(255,51,102,0.35), rgba(255,51,102,0.8))' }} />
          </div>
          <span className={`${valueClass} shrink-0 text-right text-[11px] text-white/45`}>{valueText(r)}</span>
        </div>
      ))}
    </div>
  );
};

// A number with its label, and the change against the previous period when there was one.
export const StatTile = ({ value, label, prev }) => {
  const delta = prev > 0 ? ((value - prev) / prev) * 100 : null;
  return (
    <div className="rounded-2xl border border-white/10 bg-[#0a0a0e] px-3 py-3 text-center">
      <div className="text-xl font-semibold text-white">{value}</div>
      <div className="mt-0.5 text-[10px] uppercase tracking-[0.12em] text-white/40 font-tech">{label}</div>
      {delta !== null && (
        <div className={`mt-1 text-[10px] ${delta >= 0 ? 'text-[#43E97B]' : 'text-infrared'}`}>
          {delta >= 0 ? '▲' : '▼'} {Math.abs(delta).toFixed(0)}%
        </div>
      )}
    </div>
  );
};

const placeText = (p) => p.city || p.country || '';

const ViewerInsights = ({ reach, onOpenPremium }) => {
  const { t } = useLanguage();

  // A backend from before this change sends no `premium`, only the detail.
  if (!(reach.premium ?? !!reach.viewerRoles)) {
    return (
      <Section icon={<EyeIcon />} title={t('manage.whoViewedYou')}>
        <div className="mt-3 flex items-baseline gap-2">
          <span className="text-3xl font-semibold text-white">{reach.viewers}</span>
          <span className="text-xs text-white/55">{t('manage.viewersLabel')}</span>
        </div>
        <p className="m-0 mt-2 text-xs text-white/55">{t('manage.whoViewedTeaser')}</p>
        <button className="btn btn-primary btn-sm mt-3" onClick={onOpenPremium}>{t('tour.upgradeToPremium')}</button>
      </Section>
    );
  }

  const totalViewers = ROLES.reduce((n, r) => n + (reach.viewerRoles?.[r] || 0), 0);
  const places = reach.viewerCities || [];
  const sources = Object.entries(reach.views.sources || {})
    .filter(([, n]) => n > 0)
    .map(([key, value]) => ({ key, label: t(SOURCE_LABELS[key] || 'manage.sourceOther'), value }))
    .sort((a, b) => b.value - a.value);
  const search = reach.search || { last30: 0, prev30: 0, views: 0 };
  const leads = reach.warmLeads || { total: 0, top: [] };
  const { mine, peers } = reach.funnel || {};

  return (
    <>
      <Section icon={<TrendingUpIcon />} title={t('manage.whoViewedYou')}>
        {totalViewers === 0 ? (
          <div className="action-empty mt-3">{t('manage.noViewersYet')}</div>
        ) : (
          <>
            {places.length > 0 && <Bars rows={places.map((p) => ({ key: `${p.city}|${p.country}`, label: placeText(p), value: p.viewers }))} />}
            <div className="mt-3 flex flex-wrap gap-2">
              {ROLES.filter((r) => reach.viewerRoles[r] > 0).map((r) => (
                <span key={r} className="rounded-full border border-white/10 bg-[#0a0a0e] px-3 py-1 text-[11px] text-white/70">
                  {roleLabel(r, t)} <span className="text-white">{reach.viewerRoles[r]}</span>
                </span>
              ))}
            </div>
            <p className="m-0 mt-3 text-[11px] text-white/45">{t('manage.returningViewers', { n: reach.returningViewers || 0 })}</p>
            {places.some((p) => !p.city) && <p className="m-0 mt-1 text-[11px] text-white/35">{t('manage.placesNote')}</p>}
          </>
        )}
      </Section>

      <Section icon={<SearchIcon />} title={t('manage.seenInSearch')}>
        <div className="mt-3 grid grid-cols-2 gap-2.5">
          <StatTile value={search.last30} prev={search.prev30} label={t('manage.searchAppearances')} />
          <StatTile value={search.views} label={t('manage.searchOpened')} />
        </div>
      </Section>

      {sources.length > 0 && (
        <Section icon={<EyeIcon />} title={t('manage.viewSources')}>
          <Bars rows={sources} />
        </Section>
      )}

      <Section icon={<UserIcon />} title={t('manage.warmLeads')}>
        {leads.total === 0 ? (
          <div className="action-empty mt-3">{t('manage.noWarmLeads')}</div>
        ) : (
          <>
            <p className="m-0 mt-2 text-[11px] text-white/45">{t('manage.warmLeadsHint')}</p>
            <div className="mt-3 flex flex-col gap-2">
              {leads.top.map((l, i) => (
                <div key={i} className="flex items-center justify-between rounded-xl border border-white/10 bg-[#0a0a0e] px-3 py-2 text-xs">
                  <span className="text-white/80">{profileRoleLabel(l, t)}{placeText(l) && <span className="text-white/45"> · {placeText(l)}</span>}</span>
                  <span className="text-white/45">{t('manage.visitDays', { n: l.days })}</span>
                </div>
              ))}
            </div>
            {leads.total > leads.top.length && <p className="m-0 mt-2 text-[11px] text-white/35">{t('manage.warmLeadsMore', { n: leads.total - leads.top.length })}</p>}
          </>
        )}
      </Section>

      {mine && (
        <Section icon={<TrendingUpIcon />} title={t('manage.peerTitle')}>
          {peers ? (
            <>
              <div className="mt-3 grid grid-cols-[1fr_auto_auto] gap-x-4 gap-y-2 text-xs">
                <span />
                <span className="text-right text-[10px] uppercase tracking-[0.12em] text-white/40 font-tech">{t('manage.peerYou')}</span>
                <span className="text-right text-[10px] uppercase tracking-[0.12em] text-white/40 font-tech">{t('manage.peerTypical')}</span>
                {FUNNEL.filter((k) => k in mine).map((k) => (
                  <React.Fragment key={k}>
                    <span className="text-white/70">{t(FUNNEL_LABELS[k])}</span>
                    <span className={`text-right font-semibold ${mine[k] > peers[k] ? 'text-[#43E97B]' : 'text-white'}`}>{mine[k]}</span>
                    <span className="text-right text-white/55">{Math.round(peers[k] * 10) / 10}</span>
                  </React.Fragment>
                ))}
              </div>
              <p className="m-0 mt-3 text-[11px] text-white/35">{t('manage.peerNote', { n: peers.profiles, place: peers.place })}</p>
            </>
          ) : (
            <div className="action-empty mt-3">{t('manage.peerTooFew')}</div>
          )}
        </Section>
      )}
    </>
  );
};

export default ViewerInsights;
