import { describe, expect, it } from 'vitest'
import { parseReviewVerdict } from '../src/decision.js'

describe('parseReviewVerdict', () => {
  it.each(['allow', 'ask', 'deny'] as const)('accepts strict %s', (decision) => {
    expect(parseReviewVerdict(JSON.stringify({ decision, reason: 'bounded reason' }))).toEqual({
      decision,
      reason: 'bounded reason',
    })
  })

  it.each([
    '```json\n{"decision":"allow","reason":"x"}\n```',
    '{"decision":"allow","reason":"x","extra":true}',
    '{"decision":"maybe","reason":"x"}',
    '{"decision":"allow","reason":""}',
    '["allow"]',
    'allow',
    '{"decision":"allow","reason":"x"} trailing',
  ])('rejects non-contract output: %s', (value) => {
    expect(() => parseReviewVerdict(value)).toThrow()
  })
})
