import { useEffect, useRef, useState } from "react";
import { Link, useLocation } from "react-router-dom";
import { cn } from "@/lib/cn";

/** The sections in page order, by their headings' ids, which are also their addresses. */
export const SECTIONS = [
  ["privacy-heading", "Privacy"],
  ["agents-heading", "Agents"],
  ["ai-heading", "AI reasoning"],
  ["project-history-heading", "Project history"],
  ["indexing-heading", "Indexing"],
  ["storage-heading", "Storage and backups"],
  ["service-heading", "Local service"],
] as const;

/** How far below the window's top a section counts as reached: the top bar, the strip, and a little more. */
const REACHED = 160;
/** With no scrolling for this long (ms), a section that was asked for has come to rest. */
const AT_REST = 150;

/** The section being read: the last one whose heading has passed under the bars, or the last at the page's end. */
export function sectionInView(tops: readonly number[], scrollY: number, atEnd: boolean): number {
  if (scrollY <= 0) return 0;
  if (atEnd) return tops.length - 1;
  let at = 0;
  tops.forEach((top, i) => {
    if (top <= REACHED) at = i;
  });
  return at;
}

/**
 * Follows the scroll and the address. `#id` brings its section up and moves focus to its heading, again once the
 * sections above have loaded (they grow as they do), unless the reader has moved on by then.
 */
function useSections(loaded: boolean) {
  const { hash, key } = useLocation();
  const [current, setCurrent] = useState(0);
  // A section too short to reach the top can still be the one that was asked for. It stays marked until the reader
  // scrolls: by an input we can see, or by any other way the page leaves where it came to rest, as find in page.
  const asked = useRef<number | null>(null);
  const restedAt = useRef<number | null>(null);
  const isLoaded = useRef(loaded);
  isLoaded.current = loaded;

  useEffect(() => {
    let frame = 0;
    let rest: ReturnType<typeof setTimeout> | undefined;
    const read = () => {
      frame = 0;
      if (restedAt.current !== null && Math.abs(window.scrollY - restedAt.current) > 4) {
        asked.current = null;
        restedAt.current = null;
      }
      clearTimeout(rest);
      // until the sections have loaded they still move what is below them, which isn't the reader
      rest = setTimeout(() => {
        if (asked.current === null || !isLoaded.current) return;
        // it came to rest at the section, or was taken somewhere else on the way there
        const top = document.getElementById(SECTIONS[asked.current]![0])?.getBoundingClientRect().top ?? -1;
        if (top >= 0 && top < window.innerHeight) restedAt.current = window.scrollY;
        else {
          asked.current = null;
          read();
        }
      }, AT_REST);
      const tops = SECTIONS.map(([id]) => document.getElementById(id)?.getBoundingClientRect().top ?? Infinity);
      const atEnd = window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 2;
      setCurrent(asked.current ?? sectionInView(tops, window.scrollY, atEnd));
    };
    const onScroll = () => {
      frame ||= requestAnimationFrame(read);
    };
    const moved = () => {
      asked.current = null;
      restedAt.current = null;
    };
    const own = ["wheel", "touchmove", "keydown", "pointerdown"] as const; // the reader's scrolling, not ours
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onScroll);
    for (const e of own) window.addEventListener(e, moved, { passive: true });
    read();
    return () => {
      cancelAnimationFrame(frame);
      clearTimeout(rest);
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", onScroll);
      for (const e of own) window.removeEventListener(e, moved);
    };
  }, []);

  const done = useRef<string | null>(null);
  useEffect(() => {
    const at = SECTIONS.findIndex(([id]) => `#${id}` === hash);
    const heading = at < 0 ? null : document.getElementById(SECTIONS[at]![0]);
    if (!heading) return;
    const again = done.current === key;
    if (again && asked.current !== at) return;
    done.current = key;
    asked.current = at;
    restedAt.current = null;
    setCurrent(at);
    const still = again || window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    heading.closest("section")?.scrollIntoView?.({ behavior: still ? "auto" : "smooth", block: "start" });
    heading.focus({ preventScroll: true });
    // where it comes to rest is read on the scroll this makes; when it makes none, it is at rest already
    window.dispatchEvent(new Event("scroll"));
  }, [hash, key, loaded]);

  return current;
}

/** Links to each section: beside the document where there is room, a strip under the top bar where there isn't. */
export function SectionNav({ loaded }: { loaded: boolean }) {
  const current = useSections(loaded);
  const list = useRef<HTMLUListElement>(null);
  // keep the marked link in sight in the strip
  useEffect(() => {
    const el = list.current;
    const link = el?.children[current] as HTMLElement | undefined;
    if (el && link && el.scrollWidth > el.clientWidth) el.scrollTo?.({ left: link.offsetLeft - (el.clientWidth - link.offsetWidth) / 2 });
  }, [current]);
  return (
    <nav aria-label="Settings sections" className="sticky top-14 z-20 -mx-4 border-b border-line bg-canvas sm:-mx-6 tabs:top-20 tabs:mx-0 tabs:self-start tabs:border-b-0">
      <ul ref={list} className="flex gap-1 overflow-x-auto px-4 py-2 sm:px-6 tabs:block tabs:space-y-0.5 tabs:overflow-visible tabs:p-0">
        {SECTIONS.map(([id, label], i) => (
          <li key={id} className="shrink-0">
            <Link
              to={`#${id}`}
              replace
              aria-current={i === current ? "location" : undefined}
              className={cn(
                "block whitespace-nowrap rounded-control px-2.5 py-1.5 text-ui transition-colors duration-[140ms] tabs:whitespace-normal",
                i === current ? "bg-selected font-semibold text-fg shadow-[inset_0_-2px_0_var(--color-accent)] tabs:shadow-[inset_2px_0_0_var(--color-accent)]" : "text-muted hover:bg-raised hover:text-fg",
              )}
            >
              {label}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}
