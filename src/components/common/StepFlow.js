import React from 'react';
import { genresList } from '../../data/profiles';

/* The pieces of a step-by-step profile flow: Add profile (a member's new
   role) and an agent's artist profile (ArtistDraftScreen) look the same. */

// Obsidian Neon micro-label above a field.
export const stepLabelClass = 'block text-[10px] font-semibold uppercase tracking-[0.15em] text-white/40 font-tech mb-2';
// A required field left empty, after a blocked step.
export const missingStyle = { border: '1px solid rgba(255, 51, 102, 0.65)' };

// The screen's header: back arrow, title, and a spacer that keeps it centred.
export const FlowHeader = ({ title, onBack }) => (
  <div className="edit-profile-header">
    <button className="back-btn" onClick={onBack}>
      <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
        <path d="M19 12H5M12 19l-7-7 7-7"/>
      </svg>
    </button>
    <h1>{title}</h1>
    <div style={{ width: '24px' }}></div>
  </div>
);

// "Step n of m", the step's title and the progress line.
export const StepHeader = ({ t, step, total, title }) => (
  <>
    <div className="mb-4">
      <p className="m-0 text-[10px] uppercase tracking-[0.2em] text-white/40 font-tech">
        {t('addProfile.stepOf', { n: step, m: total })}
      </p>
      <h2 className="m-0 mt-1 text-[20px] font-semibold text-white font-space-grotesk tracking-[-0.01em]">
        {title}
      </h2>
    </div>
    <div className="w-full h-[3px] rounded-full bg-white/10 overflow-hidden mb-6">
      <div
        className="h-full rounded-full bg-infrared transition-[width] duration-300"
        style={{ width: `${(step / total) * 100}%` }}
      />
    </div>
  </>
);

// Two-column genre chips.
export const GenreGrid = ({ selected, onToggle }) => (
  <div className="grid grid-cols-2 gap-2">
    {genresList.map(genre => {
      const isSelected = selected.includes(genre);
      return (
        <button
          key={genre}
          type="button"
          onClick={() => onToggle(genre)}
          className={`rounded-full border px-3 py-2.5 text-[12px] font-medium text-center transition-colors
                      ${isSelected
                        ? 'border-infrared/60 bg-infrared/10 text-infrared'
                        : 'border-white/10 bg-[#0a0a0e] text-white/60 hover:border-white/25'}`}
        >
          {genre}
        </button>
      );
    })}
  </div>
);

// An Instagram-style handle: the field with a fixed "@" in front.
export const HandleInput = ({ value, onChange, placeholder, missing = false, id }) => (
  <div style={{ position: 'relative' }}>
    <span style={{
      position: 'absolute',
      left: '12px',
      top: '50%',
      transform: 'translateY(-50%)',
      color: '#fff',
      fontSize: '14px',
      zIndex: 1,
    }}>@</span>
    <input
      id={id}
      type="text"
      className="form-input"
      style={{ paddingLeft: '28px', ...(missing ? missingStyle : {}) }}
      placeholder={placeholder}
      value={value}
      onChange={(e) => onChange(e.target.value)}
    />
  </div>
);

// The round mark at the top of an outcome screen: a tick, or a clock while waiting.
export const OutcomeIcon = ({ waiting = false }) => (
  <div className="w-24 h-24 rounded-full bg-infrared/10 ring-1 ring-infrared/30 flex items-center justify-center mb-7">
    {waiting ? (
      <svg width="44" height="44" viewBox="0 0 48 48" fill="none" stroke="var(--primary-pink)" strokeWidth="4" strokeLinecap="round" strokeLinejoin="round">
        <circle cx="24" cy="24" r="16" />
        <path d="M24 15v9l6 4" />
      </svg>
    ) : (
      <svg width="44" height="44" viewBox="0 0 48 48" fill="none">
        <path d="M10 24L18 32L38 12" stroke="var(--primary-pink)" strokeWidth="4" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    )}
  </div>
);

// "What happens next": numbered steps, each a title and a line.
export const NextSteps = ({ title, items }) => (
  <div className="w-full max-w-[340px] rounded-2xl border border-white/10 bg-[#0a0a0e] p-4 text-left mb-8">
    <p className="m-0 mb-3 text-[10px] font-semibold uppercase tracking-[0.2em] text-white/40 font-tech">
      {title}
    </p>
    <div className="flex flex-col gap-2.5 text-[13px] leading-relaxed text-white/50">
      {items.map(([head, line], i) => (
        <p key={head} className="m-0"><span className="text-infrared font-semibold">{i + 1}. {head}</span> — {line}</p>
      ))}
    </div>
  </div>
);

// The row under a step: back (or cancel) on the left, next (or submit) on the right.
export const StepActions = ({ back, next }) => (
  <div className="form-actions" style={{
    display: 'flex',
    justifyContent: 'space-between',
    gap: '12px',
    marginTop: '24px',
  }}>
    <button type="button" className="btn btn-secondary" onClick={back.onClick} disabled={back.disabled}>
      {back.label}
    </button>
    <button type="button" className="btn btn-primary" onClick={next.onClick} disabled={next.disabled} aria-busy={next.busy || undefined}>
      {next.label}
    </button>
  </div>
);
