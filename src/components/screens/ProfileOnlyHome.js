import React, { useEffect, useRef, useState } from 'react';
import { useAppContext } from '../../contexts/AppContext';
import { useLanguage } from '../../contexts/LanguageContext';
import apiService from '../../services/api';
import { AddIcon } from '../../utils/icons';
import { ROLES } from '../../utils/roles';
import EditProfileScreen from './EditProfileScreen';
import ArtistDraftScreen from './ArtistDraftScreen';
import AddProfileScreen from './AddProfileScreen';
import InviteFriendsSection from '../common/InviteFriendsSection';
import VerificationModal from '../common/VerificationModal';
import PublicPageCard, { StoryInvite, usePublishPage } from '../common/PublicPageCard';
import { serverErrorText } from '../../utils/errors';
import { profileRoleLabel } from '../../utils/roles';
import { Avatar } from '../desktop/primitives';
import { showToast } from '../../utils/toast';
import { appAlert } from '../../utils/dialogs';
import AgencySection from '../common/AgencySection';
import useAgency, { agencyBlockerText } from '../../hooks/useAgency';
import LoadError from '../common/LoadError';
import useBusyAction from '../../hooks/useBusyAction';
import { pendingOf } from '../../utils/agency';
import { FlowHeader } from '../common/StepFlow';

/* Pre-launch profile-only access: the whole app for these members until
   launch. Three steps that make their public page worth sharing — complete,
   verify, publish — and nothing that would show them other members (the
   server refuses those calls anyway, see tora-backend utils/access.js). */

const profileComplete = (p) => !!(p?.avatar && p?.bio && (p?.genres || []).length);

const Step = ({ n, done, title, body, action }) => (
  <div className="flex items-start gap-3 rounded-2xl border border-white/10 bg-[#101015] p-4">
    <span className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-[12px] font-semibold ${done ? 'bg-[#00C875] text-black' : 'border border-white/20 text-white/70'}`}>
      {done ? '✓' : n}
    </span>
    <span className="min-w-0 flex-1">
      <span className="block text-[14px] font-semibold text-white">{title}</span>
      <span className="mt-0.5 block text-[12.5px] leading-relaxed text-white/55">{body}</span>
    </span>
    {action}
  </div>
);

// Where each roster artist stands, from the draft's invitation (backend utils/artistDrafts).
const STATUS = { drafting: 'profileOnly.statusDrafting', in_review: 'profileOnly.statusReview', live: 'profileOnly.statusApproved' };
const statusKey = (a) => {
  if (!a.draft) return 'profileOnly.statusJoined';
  if (!a.invite) return null;
  if (a.invite.stage === 'live' && new Date(a.invite.expiresAt) < new Date()) return 'profileOnly.statusExpired';
  return STATUS[a.invite.stage] || null;
};

/* An agent builds their roster before launch as artist drafts: TORA reviews
   each one and emails the artist the invitation (backend utils/artistDrafts;
   before launch the roster has no cap, utils/agentTiers). Drafts reopen in
   the draft screen; an artist already on TORA opens in Edit profile, where
   the agent also publishes the page (the server checks the representation). */
const AgentArtists = ({ agent, verified, onOpen, onEdit }) => {
  const { t } = useLanguage();
  const [openingId, setOpeningId] = useState(null);
  const [artists, setArtists] = useState(null);
  // Representation requests still unanswered: asked, or held for an application.
  const [asked, setAsked] = useState({ sent: [], waiting: [] });

  useEffect(() => {
    let cancelled = false;
    apiService.getMyRepresentationRequests(agent.id)
      .then((r) => { if (!cancelled) setAsked({ sent: r.sent || [], waiting: r.waiting || [] }); })
      .catch(() => {});
    // The agent's own profile carries the roster with current names and photos.
    apiService.getProfile(agent.id)
      .then(async (p) => {
        const roster = ((p?.profile || p)?.representingArtists || []).filter((a) => a.profileId || a.id);
        const withInvites = await Promise.all(roster.map((a) => (a.draft
          ? apiService.getDraftInvite(a.profileId || a.id, agent.id).then((r) => ({ ...a, invite: r.invite }), () => a)
          : a)));
        if (!cancelled) setArtists(withInvites);
      })
      .catch(() => { if (!cancelled) setArtists([]); });
    return () => { cancelled = true; };
  }, [agent.id]);

  // The editor starts from what the server holds now (an artist this member
  // blocked comes back as a name only: nothing to edit).
  const shown = useRef(true);
  useEffect(() => { shown.current = true; return () => { shown.current = false; }; }, []);
  const edit = async (id) => {
    setOpeningId(id);
    try {
      const profile = await apiService.getProfile(id);
      if (!shown.current) return; // the agent opened something else meanwhile
      if (profile.blockedByMe) throw new Error('blocked');
      onEdit(profile);
    } catch {
      if (!shown.current) return;
      appAlert(t('manageArtist.loadArtistFailed'));
      setOpeningId(null);
    }
  };

  const row = 'flex w-full items-center gap-3 rounded-2xl border border-white/10 bg-[#101015] px-4 py-3 text-left';
  return (
    <section className="mt-5 flex flex-col gap-2">
      <h2 className="m-0 text-[17px] font-semibold text-white">{t('profileOnly.artistsTitle')}</h2>
      <p className="m-0 mb-1 text-[12.5px] leading-relaxed text-white/55">{t('profileOnly.artistsBody')}</p>
      <button
        type="button"
        onClick={() => onOpen(null)}
        disabled={!verified}
        className="flex w-full cursor-pointer items-center justify-between gap-3 rounded-2xl border border-dashed border-white/15 bg-transparent px-4 py-3 text-left disabled:cursor-default"
      >
        <span className="min-w-0">
          <span className={`block text-sm font-medium ${verified ? 'text-white' : 'text-white/45'}`}>{t('drafts.createCta')}</span>
          <span className="mt-0.5 block text-xs text-white/50">{verified ? t('drafts.createCtaSub') : t('profileOnly.step3AfterVerify')}</span>
        </span>
        {verified && <span className="flex shrink-0"><AddIcon /></span>}
      </button>
      {(artists || []).map((a) => {
        const id = a.profileId || a.id;
        const key = statusKey(a);
        return (
          <button key={id} type="button" className={`${row} cursor-pointer hover:border-white/25`} disabled={!!openingId} onClick={() => (a.draft ? onOpen(a) : edit(id))}>
            <Avatar profile={{ ...a, role: 'ARTIST' }} className="h-10 w-10 text-[15px]" />
            <span className="min-w-0 flex-1 truncate text-[14px] font-semibold text-white">{a.name}</span>
            {key && <span className={`shrink-0 text-[12px] ${key === 'profileOnly.statusExpired' ? 'text-[#FFB800]' : 'text-white/55'}`}>{t(key)}</span>}
            <span aria-hidden="true" className="shrink-0 text-[16px] leading-none text-white/40">{openingId === id ? '…' : '›'}</span>
          </button>
        );
      })}
      {asked.sent.map((r) => (
        <div key={r.requestId} className={row}>
          <Avatar profile={{ ...r.artist, role: 'ARTIST' }} className="h-10 w-10 text-[15px]" />
          <span className="min-w-0 flex-1 truncate text-[14px] font-semibold text-white">{r.artist.name}</span>
          <span className="shrink-0 text-[12px] text-white/55">{t(r.declined ? 'profileOnly.repDeclined' : 'profileOnly.repSentRow')}</span>
        </div>
      ))}
      {asked.waiting.map((w) => (
        <div key={w.email} className={row}>
          <span className="min-w-0 flex-1 truncate text-[14px] text-white/80">{w.email}</span>
          <span className="shrink-0 text-[12px] text-white/55">{t('profileOnly.repWaitingRow')}</span>
        </div>
      ))}
    </section>
  );
};

/* Agents asking to represent this artist (sent by email before launch,
   backend routes/artistDrafts): who, and Accept or Decline. Accepting needs
   a verified profile, as on the full app. */
const RepresentationRequests = ({ profileId, verified, onVerify }) => {
  const { t } = useLanguage();
  const [requests, setRequests] = useState([]);
  const [busy, setBusy] = useState(null); // requestId in flight
  const [done, setDone] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    let cancelled = false;
    apiService.getRepresentationRequests(profileId)
      .then((r) => { if (!cancelled) setRequests(r.requests || []); })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [profileId]);

  const answer = async (r, accept) => {
    if (busy) return;
    if (accept && !verified) { onVerify(); return; }
    setBusy(r.requestId);
    setError('');
    try {
      await (accept ? apiService.acceptRepresentationRequest(r.requestId) : apiService.declineRepresentationRequest(r.requestId));
      setRequests((list) => list.filter((x) => x.requestId !== r.requestId));
      setDone(accept ? t('profileOnly.repAccepted', { name: r.agent.name }) : '');
      if (!accept) showToast('profileOnly.repDeclined');
    } catch (e) {
      if (e?.response?.data?.code === 'VERIFICATION_REQUIRED') onVerify();
      else setError(serverErrorText(e, t, t(accept ? 'findAgent.failedToAccept' : 'findAgent.failedToDecline')));
    } finally {
      setBusy(null);
    }
  };

  if (!requests.length && !done) return null;
  return (
    <section className="mt-5 flex flex-col gap-2">
      {requests.length > 0 && <h2 className="m-0 text-[17px] font-semibold text-white">{t('profileOnly.repTitle')}</h2>}
      {requests.map((r) => (
        <div key={r.requestId} className="rounded-2xl border border-white/10 bg-[#101015] p-4">
          <div className="flex items-center gap-3">
            <Avatar profile={{ ...r.agent, role: 'AGENT' }} className="h-10 w-10 text-[15px]" />
            <span className="min-w-0 flex-1">
              <span className="block text-[14px] font-semibold text-white">{t('profileOnly.repWants', { name: r.agent.name })}</span>
              {(r.agent.agencyName || r.agent.city) && (
                <span className="mt-0.5 block truncate text-[12.5px] text-white/55">{[r.agent.agencyName, r.agent.city].filter(Boolean).join(' · ')}</span>
              )}
            </span>
          </div>
          {!verified && <p className="m-0 mt-3 text-[12.5px] leading-relaxed text-white/55">{t('profileOnly.repVerifyFirst')}</p>}
          <div className="mt-3 flex gap-2">
            <button type="button" className="btn btn-outline btn-sm flex-1" onClick={() => answer(r, false)} disabled={!!busy} aria-busy={busy === r.requestId}>{t('findAgent.decline')}</button>
            <button type="button" className="btn btn-primary btn-sm flex-1" onClick={() => answer(r, true)} disabled={!!busy} aria-busy={busy === r.requestId}>{t('findAgent.accept')}</button>
          </div>
        </div>
      ))}
      {error && <p className="m-0 text-xs text-[#FF6B6B]" role="alert">{error}</p>}
      {done && <p className="m-0 text-[12.5px] text-white/60" aria-live="polite">{done}</p>}
    </section>
  );
};

/* An agent's agency before launch (founder 2026-12-22): one card with where
   they stand. An invitation is answered here in one tap; anything more opens
   the same panel as Manage → Agency after launch, full screen. The home owns
   the fetch (`agency` = useAgency), shared with that screen. */
const AgentAgency = ({ agency: [data, reload], onManage }) => {
  const { t } = useLanguage();
  const [busy, run] = useBusyAction(reload);
  if (!data) return null;
  if (data.failed) {
    return (
      <section className="mt-5 flex flex-col gap-2">
        <h2 className="m-0 text-[17px] font-semibold text-white">{t('agency.homeTitle')}</h2>
        <LoadError onRetry={reload} />
      </section>
    );
  }
  const { organisation: org, invite, request, suggestion, blocked } = data;
  const primary = 'btn btn-primary btn-sm';
  const quiet = 'btn btn-outline btn-sm';
  const state = (() => {
    if (org) {
      const requests = pendingOf(org, 'REQUESTED').length;
      return {
        title: org.name, meta: t('agency.teamSummary', { n: org.members.length, total: org.artistTotal }),
        actions: <button type="button" className={quiet} onClick={onManage}>{t('agency.manage')}{requests > 0 && <span className="ml-2 inline-block h-2 w-2 rounded-full bg-infrared align-middle" aria-hidden />}</button>,
      };
    }
    if (invite) {
      return {
        title: t('agency.invitedYou', { agency: invite.name }), meta: t('agency.promptMembers', { n: invite.memberCount, total: invite.artistTotal }),
        actions: (
          <>
            <button type="button" className={primary} disabled={busy} onClick={() => run(() => apiService.respondOrganisationInvite(invite.memberId, true))}>{t('agency.accept')}</button>
            <button type="button" className={quiet} disabled={busy} onClick={() => run(() => apiService.respondOrganisationInvite(invite.memberId, false))}>{t('agency.decline')}</button>
          </>
        ),
      };
    }
    if (request) return { title: t('agency.requestPending', { agency: request.name }), actions: <button type="button" className={quiet} disabled={busy} onClick={() => run(() => apiService.withdrawOrganisationRequest())}>{t('agency.withdraw')}</button> };
    if (suggestion) {
      return {
        title: t('agency.promptTitle', { agency: suggestion.name }), meta: t('agency.promptMembers', { n: suggestion.memberCount, total: suggestion.artistTotal }),
        actions: <button type="button" className={primary} disabled={busy} onClick={() => run(() => apiService.requestToJoinOrganisation(), { toast: 'agency.requestSent' })}>{t('agency.join', { agency: suggestion.name })}</button>,
      };
    }
    return {
      title: blocked ? t('agency.promptTitle', { agency: blocked.name }) : t('agency.createTitle'),
      meta: blocked ? agencyBlockerText(blocked, t) : t('agency.createBody'),
      actions: <button type="button" className={primary} onClick={onManage}>{t('agency.create')}</button>,
    };
  })();
  return (
    <section className="mt-5 flex flex-col gap-2">
      <h2 className="m-0 text-[17px] font-semibold text-white">{t('agency.homeTitle')}</h2>
      <div className="rounded-2xl border border-white/10 bg-[#101015] p-4">
        <p className="m-0 text-[14px] font-semibold text-white">{state.title}</p>
        {state.meta && <p className="m-0 mt-1 text-[12.5px] leading-relaxed text-white/55">{state.meta}</p>}
        <div className="mt-3 flex flex-wrap gap-2">{state.actions}</div>
      </div>
    </section>
  );
};

/** Manage → Agency, full screen before launch (no app shell to hold it). */
const AgencyScreen = ({ agency: [data, reload], onClose }) => {
  const { t } = useLanguage();
  return (
    <div className="mx-auto w-full max-w-[640px] px-4 pb-16">
      <FlowHeader title={t('agency.homeTitle')} onBack={onClose} />
      <AgencySection data={data} reload={reload} />
    </div>
  );
};

// `verifyPrompt`: an action was refused until the profile is verified (App.js);
// the window opens over whichever screen is up.
const ProfileOnlyHome = ({ onSignOut, verifyPrompt = null, onVerifyClosed }) => {
  const { user, userProfiles, switchProfile } = useAppContext();
  const { t } = useLanguage();
  const [editing, setEditing] = useState(null);
  const [verifying, setVerifying] = useState(false);
  const [page, setPage] = useState(null);
  // An agent's artist draft open: {} starts a new one, { artist } continues one.
  const [draft, setDraft] = useState(null);
  // A represented artist already on TORA, open in Edit profile.
  const [artist, setArtist] = useState(null);
  const [addingProfile, setAddingProfile] = useState(false);
  const [agencyOpen, setAgencyOpen] = useState(false);
  // One agency fetch for the card and its full-screen panel (agents only).
  const agency = useAgency(user?.role === 'AGENT', user?.verifyStatus);
  const pageCardRef = useRef(null);
  const { publish, busy: publishing, moment } = usePublishPage(user, () => setEditing({ section: 'publicPage' }));

  // No app shell here (no header, tab bar or pane): .profile-only-edit gives
  // Edit profile the whole phone height and the desktop pane layout.
  // `editing`: { section } to open at ('links' from Verify), or {}.
  const verifyModal = (verifying || verifyPrompt) && (
    <VerificationModal
      contextMessage={verifyPrompt?.contextMessage}
      onClose={() => { setVerifying(false); onVerifyClosed?.(); }}
      onEditProfile={(focus) => { setDraft(null); setArtist(null); setAgencyOpen(false); setAddingProfile(false); setEditing({ section: focus }); }}
    />
  );
  const screen = (content) => <>{content}{verifyModal}</>;
  if (editing) return screen(<div className="profile-only-edit"><EditProfileScreen focus={editing.section ? editing : null} onClose={() => setEditing(null)} /></div>);
  // Another role (artist and promoter, say): an application TORA reviews, as on the full app.
  const takenRoles = userProfiles.map((p) => p.role);
  if (addingProfile) return screen(<div className="profile-only-edit"><AddProfileScreen takenRoles={takenRoles} onClose={() => setAddingProfile(false)} /></div>);
  // The card shares this panel's fetch and reload.
  if (agencyOpen) return screen(<div className="profile-only-edit"><AgencyScreen agency={agency} onClose={() => setAgencyOpen(false)} /></div>);
  // The roster below reloads when this closes (it remounts).
  if (draft) {
    return screen(
      <div className="profile-only-edit">
        <ArtistDraftScreen agentProfileId={user.id} artist={draft.artist || null} onClose={() => setDraft(null)} />
      </div>,
    );
  }

  if (artist) {
    return screen(
      <div className="profile-only-edit">
        <EditProfileScreen managed={artist} onManagedChange={(patch) => setArtist((prev) => prev && { ...prev, ...patch })} onClose={() => setArtist(null)} />
      </div>,
    );
  }

  const verified = user?.verifyStatus === 'VERIFIED';
  const artistProfile = user?.role === 'ARTIST' ? user : userProfiles.find((p) => p.role === 'ARTIST');
  const inReview = user?.verifyStatus === 'PENDING_REVIEW';
  const linkButton = 'shrink-0 cursor-pointer rounded-lg border-0 bg-transparent p-0 text-[12.5px] font-semibold text-infrared';

  // Its own scroller: body and #root never scroll (styles/index.css).
  return (
    <div className="h-[100dvh] overflow-y-auto overscroll-contain bg-black text-white">
      <header className="flex items-center justify-between px-4 py-3">
        <img src="/tora_logo_white.png" alt="TORA" className="block h-6 w-auto" />
        <button type="button" onClick={onSignOut} className="cursor-pointer border-0 bg-transparent text-[12.5px] text-white/55 hover:text-white">
          {t('settings.signOut')}
        </button>
      </header>

      <main className="mx-auto flex w-full max-w-[560px] flex-col gap-3 px-4 pb-16 pt-6">
        {/* One page per profile: a second role is completed, verified and published on its own. */}
        {userProfiles.length > 1 ? (
          <div className="flex flex-wrap gap-2">
            {userProfiles.map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => { setPage(null); switchProfile(p.id); }}
                className={`cursor-pointer rounded-full border px-3 py-1.5 text-[12px] ${p.id === user?.id ? 'border-white bg-white font-semibold text-black' : 'border-white/20 bg-transparent text-white/70 hover:text-white'}`}
              >
                {p.name} · {profileRoleLabel(p, t)}
              </button>
            ))}
          </div>
        ) : (
          <p className="m-0 text-[11px] uppercase tracking-[0.16em] text-white/45">{user?.name}</p>
        )}
        <h1 className="m-0 text-[30px] font-bold leading-tight">{t('profileOnly.title')}</h1>
        <p className="m-0 mb-3 text-[14.5px] leading-relaxed text-white/70">{t('profileOnly.intro')}</p>
        {verified && page?.enabled && <StoryInvite key={`story-${user.id}`} profile={user} slug={page.slug} />}
        {/* An agent asking to represent them needs an answer: first, above the steps,
            whichever of the account's profiles is open (the request is to the artist one). */}
        {artistProfile && (
          <RepresentationRequests
            key={`requests-${artistProfile.id}`}
            profileId={artistProfile.id}
            verified={artistProfile.verifyStatus === 'VERIFIED'}
            onVerify={() => { if (artistProfile.id !== user.id) switchProfile(artistProfile.id); setVerifying(true); }}
          />
        )}

        <Step
          n={1}
          done={profileComplete(user)}
          title={t('profileOnly.step1Title')}
          body={t('profileOnly.step1Body')}
          action={<button type="button" className={linkButton} onClick={() => setEditing({})}>{t('profileOnly.editProfile')}</button>}
        />
        <Step
          n={2}
          done={verified}
          title={t('profileOnly.step2Title')}
          body={inReview ? t('verify.inReviewTitle') : t(user?.role === 'AGENT' ? 'profileOnly.step2BodyAgent' : 'profileOnly.step2Body')}
          action={!verified && (
            <button type="button" className={linkButton} onClick={() => setVerifying(true)}>
              {inReview ? t('verify.statusButton') : t('verify.verifyButton')}
            </button>
          )}
        />
        <Step
          n={3}
          done={verified && !!page?.enabled}
          title={t('profileOnly.step3Title')}
          body={t('profileOnly.step3Body')}
          action={verified ? !page?.problem && (
            <button
              type="button"
              className={linkButton}
              disabled={publishing}
              onClick={page?.enabled ? () => pageCardRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' }) : publish}
            >
              {t(page?.enabled ? 'profileOnly.step3Share' : 'profileOnly.step3Publish')}
            </button>
          ) : (
            <span className="shrink-0 text-[12px] text-white/35">{t('profileOnly.step3AfterVerify')}</span>
          )}
        />
        {/* Once verified: page off (publish) or live (link, share sheet, Instagram step). */}
        {verified && <div ref={pageCardRef}><PublicPageCard key={user.id} profile={user} storyInvite={false} onState={setPage} onVerify={() => setVerifying(true)} onEdit={() => setEditing({ section: 'publicPage' })} /></div>}
        {user?.role === 'AGENT' && <AgentArtists key={`artists-${user.id}`} agent={user} verified={verified} onOpen={(a) => setDraft({ artist: a })} onEdit={setArtist} />}
        {user?.role === 'AGENT' && <AgentAgency agency={agency} onManage={() => setAgencyOpen(true)} />}

        {ROLES.some((r) => !takenRoles.includes(r)) && (
          <button
            type="button"
            onClick={() => setAddingProfile(true)}
            className="mt-5 flex w-full cursor-pointer items-center justify-between gap-3 rounded-2xl border border-dashed border-white/15 bg-transparent px-4 py-3 text-left"
          >
            <span className="min-w-0">
              <span className="block text-sm font-medium text-white">{t('profileOnly.addProfile')}</span>
              <span className="mt-0.5 block text-xs text-white/50">{t('profileOnly.addProfileSub')}</span>
            </span>
            <span className="flex shrink-0"><AddIcon /></span>
          </button>
        )}
        {/* Friends apply through the member's link (the admin sees who invited them); no reward before launch. */}
        <InviteFriendsSection prelaunch />

        <p className="m-0 mt-4 text-[12.5px] leading-relaxed text-white/45">{t('profileOnly.launchNote')}</p>
      </main>

      {moment}
      {verifyModal}
    </div>
  );
};

export default ProfileOnlyHome;
