const START = "\u0002";
const END = "\u0003";

/**
 * Renders a search snippet from the server, where matches are wrapped in U+0002 … U+0003.
 * Everything is rendered as React text nodes (never as HTML), so memory content such as
 * "<img onerror=…>" is shown literally and cannot execute.
 */
export function Highlighted({ text }: { text: string }) {
  const parts = text.split(new RegExp(`(${START}[^${END}]*${END})`));
  return (
    <>
      {parts.map((part, i) =>
        part.startsWith(START) ? (
          <mark key={i} className="rounded-sm bg-accent-soft px-0.5 text-fg">
            {part.slice(1, part.endsWith(END) ? -1 : undefined)}
          </mark>
        ) : (
          // A stray or unterminated marker must never reach the screen as a control character.
          <span key={i}>{part.replaceAll(START, "").replaceAll(END, "")}</span>
        ),
      )}
    </>
  );
}
