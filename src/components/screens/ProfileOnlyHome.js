import React, { useEffect, useRef, useState } from 'react';
import { useAppContext } from '../../contexts/AppContext';
import { useLanguage } from '../../contexts/LanguageContext';
import apiService from '../../services/api';
import { AddIcon } from '../../utils/icons';
import { getAvatarClass, ROLES } from '../../utils/roles';
import EditProfileScreen from './EditProfileScreen';
import ArtistDraftScreen from './ArtistDraftScreen';
import AddProfileScreen from './AddProfileScreen';
import InviteFriendsSection from '../common/InviteFriendsSection';
import VerificationModal from '../common/VerificationModal';
import PublicPageCard, { StoryInvite } from '../common/PublicPageCard';
import { roleLabel } from '../../utils/roles';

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
   the draft screen; an artist who took theirs over is shown as on TORA. */
const AgentArtists = ({ agent, verified, onOpen }) => {
  const { t } = useLanguage();
  const [artists, setArtists] = useState(null);

  useEffect(() => {
    let cancelled = false;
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
        const inner = (
          <>
            <span className={`flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-full text-[15px] font-semibold text-white ${a.avatar ? 'bg-[#0a0a0e]' : getAvatarClass('ARTIST')}`}>
              {a.avatar ? <img src={a.avatar} alt="" className="h-full w-full object-cover" /> : (a.name || '?').trim()[0]?.toUpperCase()}
            </span>
            <span className="min-w-0 flex-1 truncate text-[14px] font-semibold text-white">{a.name}</span>
            {key && <span className={`shrink-0 text-[12px] ${key === 'profileOnly.statusExpired' ? 'text-[#FFB800]' : 'text-white/55'}`}>{t(key)}</span>}
          </>
        );
        return a.draft
          ? <button key={id} type="button" className={`${row} cursor-pointer hover:border-white/25`} onClick={() => onOpen(a)}>{inner}</button>
          : <div key={id} className={row}>{inner}</div>;
      })}
    </section>
  );
};

const ProfileOnlyHome = ({ onSignOut }) => {
  const { user, userProfiles, switchProfile } = useAppContext();
  const { t } = useLanguage();
  const [editing, setEditing] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const [page, setPage] = useState(null);
  // An agent's artist draft open: {} starts a new one, { artist } continues one.
  const [draft, setDraft] = useState(null);
  const [addingProfile, setAddingProfile] = useState(false);
  const pageCardRef = useRef(null);

  // No app shell here (no header, tab bar or pane): .profile-only-edit gives
  // Edit profile the whole phone height and the desktop pane layout.
  if (editing) return <div className="profile-only-edit"><EditProfileScreen onClose={() => setEditing(false)} /></div>;
  // Another role (artist and promoter, say): an application TORA reviews, as on the full app.
  const takenRoles = userProfiles.map((p) => p.role);
  if (addingProfile) return <div className="profile-only-edit"><AddProfileScreen takenRoles={takenRoles} onClose={() => setAddingProfile(false)} /></div>;
  // The roster below reloads when this closes (it remounts).
  if (draft) {
    return (
      <div className="profile-only-edit">
        <ArtistDraftScreen agentProfileId={user.id} artist={draft.artist || null} onClose={() => setDraft(null)} />
      </div>
    );
  }

  const verified = user?.verifyStatus === 'VERIFIED';
  const inReview = user?.verifyStatus === 'PENDING_REVIEW';
  const linkButton = 'shrink-0 cursor-pointer rounded-lg border-0 bg-transparent p-0 text-[12.5px] font-semibold text-infrared';

  return (
    <div className="min-h-[100dvh] bg-black text-white">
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
                {p.name} · {roleLabel(p.role, t)}
              </button>
            ))}
          </div>
        ) : (
          <p className="m-0 text-[11px] uppercase tracking-[0.16em] text-white/45">{user?.name}</p>
        )}
        <h1 className="m-0 text-[30px] font-bold leading-tight">{t('profileOnly.title')}</h1>
        <p className="m-0 mb-3 text-[14.5px] leading-relaxed text-white/70">{t('profileOnly.intro')}</p>
        {verified && page?.enabled && <StoryInvite key={user.id} profile={user} slug={page.slug} />}

        <Step
          n={1}
          done={profileComplete(user)}
          title={t('profileOnly.step1Title')}
          body={t('profileOnly.step1Body')}
          action={<button type="button" className={linkButton} onClick={() => setEditing(true)}>{t('profileOnly.editProfile')}</button>}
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
          action={verified ? (
            <button type="button" className={linkButton} onClick={() => pageCardRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' })}>
              {t(page?.enabled ? 'profileOnly.step3Share' : 'profileOnly.step3Publish')}
            </button>
          ) : (
            <span className="shrink-0 text-[12px] text-white/35">{t('profileOnly.step3AfterVerify')}</span>
          )}
        />
        {/* Once verified: page off (publish) or live (link, share sheet, Instagram step). */}
        {verified && <div ref={pageCardRef}><PublicPageCard key={user.id} profile={user} storyInvite={false} onState={setPage} onVerify={() => setVerifying(true)} onEdit={() => setEditing(true)} /></div>}
        {user?.role === 'AGENT' && <AgentArtists key={user.id} agent={user} verified={verified} onOpen={(artist) => setDraft({ artist })} />}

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

      {verifying && <VerificationModal onClose={() => setVerifying(false)} />}
    </div>
  );
};

export default ProfileOnlyHome;
