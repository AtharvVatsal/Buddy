export function LogoMark({ className = "size-7" }: { className?: string }) {
  return (
    <svg viewBox="0 0 32 32" className={className} aria-hidden>
      <rect width="32" height="32" rx="8" fill="var(--color-raised)" stroke="var(--color-line-strong)" />
      <path
        d="M11 8v16M11 9h5.6a4 4 0 0 1 0 8H11m6 0a4.4 4.4 0 0 1 0 8.8H11"
        fill="none"
        stroke="var(--color-accent)"
        strokeWidth="2.4"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <circle cx="24.5" cy="8" r="2.4" fill="var(--color-teal)" />
    </svg>
  );
}
