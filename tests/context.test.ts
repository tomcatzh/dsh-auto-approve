import { describe, expect, it } from 'vitest'
import { buildReviewEnvelope, findPendingArguments } from '../src/context.js'

function requestFixture() {
  const image = {
    type: 'image',
    attachment: { attachmentId: 'attachment-1', mediaType: 'image/png', bytes: 10, width: 1, height: 1, name: 'proof.png' },
  }
  const session = {
    id: 'session-1',
    header: { cwd: '/workspace' },
    events: [
      { type: 'tool/call', data: { callId: 'call-1', name: 'bash', arguments: '{"command":"rm -rf /tmp/example"}' } },
    ],
    requestHeader: () => ({
      config: { provider: 'conversation', model: 'main' },
      system: 'original system prompt',
      tools: [{ name: 'bash', description: 'shell', parameters: { type: 'object' } }],
    }),
    deriveMessages: () => [{
      id: 'message-1', role: 'user', source: { kind: 'user' },
      content: [{ type: 'text', text: 'delete exactly the example target' }, image],
    }],
  }
  return {
    agent: { session }, toolName: 'bash', callId: 'call-1', reason: 'requires expanded permission',
  } as any
}

describe('review envelope', () => {
  it('submits exact args, reason, full header, transcript, cwd, and images', () => {
    const request = requestFixture()
    expect(findPendingArguments(request)).toBe('{"command":"rm -rf /tmp/example"}')
    const envelope = buildReviewEnvelope(request)
    expect(envelope.rawArguments).toBe('{"command":"rm -rf /tmp/example"}')
    expect(envelope.text).toContain('requires expanded permission')
    expect(envelope.text).toContain('original system prompt')
    expect(envelope.text).toContain('delete exactly the example target')
    expect(envelope.text).toContain('/workspace')
    expect(envelope.text).toContain('BEGIN_UNTRUSTED_REVIEW_MATERIAL')
    expect(envelope.images).toHaveLength(1)
  })

  it('fails closed to manual routing when exact args cannot be reconstructed', () => {
    const request = requestFixture()
    request.callId = undefined
    expect(() => buildReviewEnvelope(request)).toThrow('exact arguments are unavailable')
  })
})
