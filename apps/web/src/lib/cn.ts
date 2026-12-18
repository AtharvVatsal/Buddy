import { clsx, type ClassValue } from "clsx";
import { extendTailwindMerge } from "tailwind-merge";

/**
 * The type scale's sizes (styles.css @theme --text-*). tailwind-merge only knows Tailwind's own sizes, so without this
 * it reads `text-lead` as a colour and drops it when a colour such as `text-fg` follows.
 */
const TYPE_SCALE = ["display", "title", "lead", "section", "body", "ui", "meta", "micro"];

const twMerge = extendTailwindMerge({
  extend: { classGroups: { "font-size": [{ text: TYPE_SCALE }] } },
});

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}
