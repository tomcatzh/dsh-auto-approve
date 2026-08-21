import type { ReviewDecision } from './decision.js'

export type AuditSource = 'reviewer' | 'reviewer-fallback' | 'disabled'
export type ReviewerFallbackKind = 'no-reviewers-configured' | 'reviewers-unavailable'

export interface ReviewFailureView {
  provider: string
  model: string
  category: string
}

export interface ReviewAuditEntry {
  id: number
  time: number
  sessionId: string
  toolName: string
  source: AuditSource
  fallbackKind?: ReviewerFallbackKind
  decision: ReviewDecision | 'manual'
  outcome: 'allowed-once' | 'rejected' | 'manual'
  provider?: string
  model?: string
  reason: string
  failures: ReviewFailureView[]
}

function safeText(value: string): string {
  return value
    .replace(/(?:sk|pk|rk|ghp|github_pat|xox[baprs]|AIza)[-_A-Za-z0-9]{12,}/gi, '[redacted]')
    .replace(/Bearer\s+\S+/gi, 'Bearer [redacted]')
    .replace(/[A-Za-z0-9+/=_-]{48,}/g, '[redacted]')
    .slice(0, 320)
}

export class ReviewAuditLog {
  private entries: ReviewAuditEntry[] = []
  private nextId = 1

  add(entry: Omit<ReviewAuditEntry, 'id' | 'time' | 'reason'> & { reason: string }): ReviewAuditEntry {
    const stored: ReviewAuditEntry = Object.freeze({
      ...entry,
      id: this.nextId++,
      time: Date.now(),
      reason: safeText(entry.reason),
      failures: entry.failures.map((failure) => Object.freeze({ ...failure })),
    })
    this.entries = [stored, ...this.entries].slice(0, 50)
    return stored
  }

  list(): ReviewAuditEntry[] {
    return this.entries.map((entry) => ({ ...entry, failures: entry.failures.map((failure) => ({ ...failure })) }))
  }

  clear(): void {
    this.entries = []
  }
}
