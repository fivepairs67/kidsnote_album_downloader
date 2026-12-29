// The popup and page share the same rule, including runs that only skipped files.
export function showResultLinks(progress) {
  return progress?.phase === 'done' && !progress.failures;
}
