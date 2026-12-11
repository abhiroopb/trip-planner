import type { DataIssue } from '../types'

/**
 * Stale/policy-only notes from the planning phase that aren't live
 * data-quality problems anymore. Filtered at every render so they
 * can't leak through bundled data, live-sheet sync, OR persisted
 * localStorage state.
 */
export const SUPPRESSED_ISSUE_PATTERNS: RegExp[] = [
  /Google\/TripAdvisor.*API/i,           // Policy reminder, not a data defect
  /Existing agenda tabs are freeform/i,  // Structured App_* tabs already drive sync
]

export function filterSuppressedIssues(issues: DataIssue[]): DataIssue[] {
  return issues.filter(
    (issue) => !SUPPRESSED_ISSUE_PATTERNS.some((re) => re.test(issue.title ?? '')),
  )
}
