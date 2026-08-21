export type ReviewDecision = 'allow' | 'ask' | 'deny'

export interface ReviewVerdict {
  decision: ReviewDecision
  reason: string
}

export function parseReviewVerdict(text: string): ReviewVerdict {
  let value: unknown
  try {
    value = JSON.parse(text.trim())
  } catch {
    throw new Error('reviewer output is not one JSON value')
  }
  if (value === null || Array.isArray(value) || typeof value !== 'object') {
    throw new Error('reviewer output must be an object')
  }
  const record = value as Record<string, unknown>
  const keys = Object.keys(record).sort()
  if (keys.length !== 2 || keys[0] !== 'decision' || keys[1] !== 'reason') {
    throw new Error('reviewer output must contain exactly decision and reason')
  }
  if (record.decision !== 'allow' && record.decision !== 'ask' && record.decision !== 'deny') {
    throw new Error('reviewer decision must be allow, ask, or deny')
  }
  if (typeof record.reason !== 'string' || record.reason.trim() === '') {
    throw new Error('reviewer reason must be a non-empty string')
  }
  return { decision: record.decision, reason: record.reason.trim() }
}
