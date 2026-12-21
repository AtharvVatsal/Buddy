/**
 * Buddy's mark: a B whose two bowls meet at a node. The stem is one unbroken stroke so the letter reads as B at 16px;
 * the node, ringed in the tile's colour, sits at the joint. Flat inks from the tokens, no gradient.
 */
export function LogoMark({ className = "size-7" }: { className?: string }) {
  return (
    <svg viewBox="0 0 32 32" className={className} aria-hidden>
      <rect x="1" y="1" width="30" height="30" rx="8" fill="var(--color-panel)" stroke="var(--color-line-strong)" />
      <path
        d="M11 8.5v15M11 8.5h5.5a3.75 3.75 0 0 1 0 7.5H11M11 16h6.3a3.75 3.75 0 0 1 0 7.5H11"
        fill="none"
        stroke="var(--color-fg)"
        strokeWidth="3"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <circle cx="16.6" cy="16" r="2.9" fill="var(--color-accent)" stroke="var(--color-panel)" strokeWidth="1.2" />
    </svg>
  );
}
