"use client";

export function ProjectsEmptyIllustration() {
  return (
    <svg
      className="tc-empty-wireframe"
      width="112"
      height="76"
      viewBox="0 0 112 76"
      fill="none"
      aria-hidden="true"
    >
      {/* Subtle blueprint grid */}
      <path
        d="M8 14H104M8 38H104M8 62H104M24 6V70M56 6V70M88 6V70"
        stroke="currentColor"
        strokeOpacity="0.1"
        strokeWidth="1"
        strokeDasharray="2 3"
      />
      {/* Left tensor module box */}
      <rect x="12" y="20" width="28" height="36" rx="5" stroke="currentColor" strokeOpacity="0.45" strokeWidth="1.4" />
      <path d="M18 30H34M18 38H30M18 46H26" stroke="currentColor" strokeOpacity="0.35" strokeWidth="1.4" strokeLinecap="round" />
      {/* Center connector flow */}
      <path d="M40 38H52M68 38H76" stroke="currentColor" strokeOpacity="0.45" strokeWidth="1.4" />
      {/* Active ember kernel node */}
      <rect x="52" y="28" width="16" height="20" rx="4" stroke="var(--accent-warm)" strokeWidth="1.6" fill="var(--accent-warm)" fillOpacity="0.12" />
      <circle cx="60" cy="38" r="2.5" fill="var(--accent-warm)" />
      {/* Right local GPU runner rack */}
      <rect x="76" y="16" width="26" height="44" rx="5" stroke="currentColor" strokeOpacity="0.45" strokeWidth="1.4" />
      <rect x="82" y="23" width="14" height="6" rx="2" stroke="currentColor" strokeOpacity="0.4" strokeWidth="1.2" />
      <rect x="82" y="34" width="14" height="6" rx="2" stroke="currentColor" strokeOpacity="0.4" strokeWidth="1.2" />
      <circle cx="85" cy="49" r="2" fill="var(--accent-warm)" />
      <path d="M90 49H96" stroke="currentColor" strokeOpacity="0.4" strokeWidth="1.4" strokeLinecap="round" />
    </svg>
  );
}

export function BookshelfEmptyIllustration() {
  return (
    <svg
      className="tc-empty-wireframe"
      width="112"
      height="76"
      viewBox="0 0 112 76"
      fill="none"
      aria-hidden="true"
    >
      <path
        d="M8 64H104"
        stroke="currentColor"
        strokeOpacity="0.24"
        strokeWidth="1.4"
        strokeLinecap="round"
      />
      {/* Back document sheet */}
      <rect x="20" y="12" width="38" height="48" rx="5" stroke="currentColor" strokeOpacity="0.28" strokeWidth="1.3" />
      {/* Front active paper with ember bookmark */}
      <rect x="34" y="16" width="44" height="48" rx="5" fill="var(--surface-1)" stroke="currentColor" strokeOpacity="0.52" strokeWidth="1.5" />
      <path d="M62 16V30L66.5 26.8L71 30V16" fill="var(--accent-warm)" fillOpacity="0.2" stroke="var(--accent-warm)" strokeWidth="1.4" strokeLinejoin="round" />
      <path d="M42 29H56M42 38H68M42 46H64M42 54H54" stroke="currentColor" strokeOpacity="0.38" strokeWidth="1.4" strokeLinecap="round" />
      {/* Subtle annotation highlight stroke */}
      <rect x="42" y="35.5" width="18" height="5" rx="2" fill="var(--accent-warm)" fillOpacity="0.18" />
    </svg>
  );
}

export function StudyPlansEmptyIllustration() {
  return (
    <svg
      className="tc-empty-wireframe"
      width="112"
      height="76"
      viewBox="0 0 112 76"
      fill="none"
      aria-hidden="true"
    >
      <path
        d="M14 58L56 68L98 58M14 44L56 54L98 44"
        stroke="currentColor"
        strokeOpacity="0.28"
        strokeWidth="1.4"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M56 12L96 24L56 36L16 24L56 12Z"
        fill="var(--accent-warm)"
        fillOpacity="0.12"
        stroke="var(--accent-warm)"
        strokeWidth="1.6"
        strokeLinejoin="round"
      />
      <circle cx="56" cy="24" r="3" fill="var(--accent-warm)" />
    </svg>
  );
}

export function WishlistEmptyIllustration() {
  return (
    <svg
      className="tc-empty-wireframe"
      width="112"
      height="76"
      viewBox="0 0 112 76"
      fill="none"
      aria-hidden="true"
    >
      <rect x="16" y="14" width="80" height="48" rx="8" stroke="currentColor" strokeOpacity="0.34" strokeWidth="1.4" strokeDasharray="3 3" />
      <path
        d="M56 23L59.4 32.6L69 36L59.4 39.4L56 49L52.6 39.4L43 36L52.6 32.6L56 23Z"
        fill="var(--accent-warm)"
        fillOpacity="0.18"
        stroke="var(--accent-warm)"
        strokeWidth="1.5"
        strokeLinejoin="round"
      />
      <circle cx="77" cy="26" r="2" fill="var(--accent-warm)" fillOpacity="0.7" />
      <circle cx="35" cy="48" r="1.8" fill="currentColor" fillOpacity="0.45" />
    </svg>
  );
}
