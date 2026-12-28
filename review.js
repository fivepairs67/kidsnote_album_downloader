const week = 7 * 24 * 60 * 60 * 1000;
const maxInvites = 3;

// Older builds only stored a string. Their first display time is unknown.
export function reviewState(value, now) {
  if (value === 'shown' || value === 'closed') return { count: 1, nextAt: now + week };
  if (value == null) return { count: 0, nextAt: 0 };
  return value;
}

export function nextInvite(current, progress, now) {
  if (!Number.isInteger(current?.count) || current.count < 0 || current.count >= maxInvites) return null;
  if (progress?.phase !== 'done' || !(progress.savedCount > 0) || progress.failures) return null;
  // A past result can be opened days later. Only a new qualifying completion counts.
  if (!(progress.completedAt >= current.nextAt) || now < current.nextAt) return null;
  return { count: current.count + 1, nextAt: now + week };
}
