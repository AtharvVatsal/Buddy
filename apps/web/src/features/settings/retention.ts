/** Would keeping sessions for `next` days delete something that `saved` keeps? Null keeps everything. */
export const isShorter = (next: number | null, saved: number | null) => next !== null && (saved === null || next < saved);

/** A retention period as the list shows it. */
export const keepText = (days: number | null) => (days === null ? "Until I delete them" : days === 1 ? "1 day" : `${days} days`);
