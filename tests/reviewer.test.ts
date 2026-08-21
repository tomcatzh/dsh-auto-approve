import { describe, expect, it, vi } from 'vitest'
import { ReviewAuditLog } from '../src/audit.js'
import { DEFAULT_CONFIG, type AutoApproveConfig } from '../src/config.js'
import { ApprovalReviewer } from '../src/reviewer.js'

function requestFixture() {
  return {
    agent: { session: { id: 'session-1' } },
    toolName: 'bash', callId: 'call-1', reason: 'test',
  } as any
}

function config(models: AutoApproveConfig['models'], enabled = true): AutoApproveConfig {
  return { ...DEFAULT_CONFIG, enabled, models }
}

const active = { isActive: () => true }

describe('ApprovalReviewer routing', () => {
  it('stops fallback after the first valid allow and maps to allowed-once', async () => {
    const audit = new ReviewAuditLog()
    const reviewModel = vi.fn()
      .mockRejectedValueOnce(new Error('transport'))
      .mockResolvedValueOnce({ decision: 'allow', reason: 'matches intent' })
    const reviewer = new ApprovalReviewer({} as any, () => config([
      { provider: 'p1', model: 'm1' },
      { provider: 'p2', model: 'm2' },
      { provider: 'p3', model: 'm3' },
    ]), audit, { ...active, reviewModel })
    const next = vi.fn().mockResolvedValue('rejected')
    await expect(reviewer.handle(requestFixture(), next)).resolves.toBe('allowed-once')
    expect(reviewModel).toHaveBeenCalledTimes(2)
    expect(next).not.toHaveBeenCalled()
    expect(audit.list()[0]).toMatchObject({ decision: 'allow', provider: 'p2', model: 'm2' })
  })

  it('treats a valid ask as terminal and invokes the human chain', async () => {
    const audit = new ReviewAuditLog()
    const reviewModel = vi.fn().mockResolvedValue({ decision: 'ask', reason: 'target needs judgment' })
    const reviewer = new ApprovalReviewer({} as any, () => config([
      { provider: 'p1', model: 'm1' }, { provider: 'p2', model: 'm2' },
    ]), audit, { ...active, reviewModel })
    const next = vi.fn().mockResolvedValue('allowed-once')
    await expect(reviewer.handle(requestFixture(), next)).resolves.toBe('allowed-once')
    expect(reviewModel).toHaveBeenCalledTimes(1)
    expect(next).toHaveBeenCalledTimes(1)
    expect(audit.list()[0]).toMatchObject({ decision: 'ask', outcome: 'manual', source: 'reviewer' })
  })

  it('maps deny to rejected without asking a human', async () => {
    const audit = new ReviewAuditLog()
    const reviewer = new ApprovalReviewer({} as any, () => config([{ provider: 'p', model: 'm' }]), audit, {
      ...active,
      reviewModel: async () => ({ decision: 'deny', reason: 'conflicts with intent' }),
    })
    const next = vi.fn()
    await expect(reviewer.handle(requestFixture(), next)).resolves.toBe('rejected')
    expect(next).not.toHaveBeenCalled()
  })

  it('routes all model failures to human without fabricating ask', async () => {
    const audit = new ReviewAuditLog()
    const reviewer = new ApprovalReviewer({} as any, () => config([
      { provider: 'p1', model: 'm1' }, { provider: 'p2', model: 'm2' },
    ]), audit, { ...active, reviewModel: async () => { throw new Error('unavailable') } })
    const next = vi.fn().mockResolvedValue('rejected')
    await expect(reviewer.handle(requestFixture(), next)).resolves.toBe('rejected')
    expect(next).toHaveBeenCalledTimes(1)
    expect(audit.list()[0]).toMatchObject({
      decision: 'manual', source: 'reviewer-fallback', outcome: 'manual', fallbackKind: 'reviewers-unavailable',
    })
    expect(audit.list()[0].failures).toHaveLength(2)
  })

  it('routes an empty list and disabled mode directly to human', async () => {
    for (const enabled of [true, false]) {
      const audit = new ReviewAuditLog()
      const reviewer = new ApprovalReviewer({} as any, () => config([], enabled), audit, active)
      const next = vi.fn().mockResolvedValue('allowed-once')
      await expect(reviewer.handle(requestFixture(), next)).resolves.toBe('allowed-once')
      expect(next).toHaveBeenCalledTimes(1)
      expect(audit.list()[0].decision).toBe('manual')
      expect(audit.list()[0].fallbackKind).toBe(enabled ? 'no-reviewers-configured' : undefined)
    }
  })

  it('leaves the original approval chain untouched outside Auto Approve mode', async () => {
    const audit = new ReviewAuditLog()
    const reviewModel = vi.fn().mockResolvedValue({ decision: 'allow', reason: 'unused' })
    const ctx = { permissionPresets: { current: () => 'workspace-write' } } as any
    const reviewer = new ApprovalReviewer(ctx, () => config([{ provider: 'p', model: 'm' }]), audit, { reviewModel })
    const next = vi.fn().mockResolvedValue('allowed-once')

    await expect(reviewer.handle({
      ...requestFixture(),
      agent: { session: { id: 'session-1', events: [] } },
    } as any, next)).resolves.toBe('allowed-once')

    expect(reviewModel).not.toHaveBeenCalled()
    expect(next).toHaveBeenCalledTimes(1)
    expect(audit.list()).toEqual([])
  })

  it('activates the reviewer only for the Auto Approve permission preset', async () => {
    const audit = new ReviewAuditLog()
    const reviewModel = vi.fn().mockResolvedValue({ decision: 'allow', reason: 'verified' })
    const current = vi.fn().mockReturnValue('auto-approve')
    const reviewer = new ApprovalReviewer(
      { permissionPresets: { current } } as any,
      () => config([{ provider: 'p', model: 'm' }]),
      audit,
      { reviewModel },
    )
    const next = vi.fn().mockResolvedValue('rejected')
    const request = {
      ...requestFixture(),
      agent: { session: { id: 'session-1', events: [{ type: 'permission-preset', preset: 'auto-approve' }] } },
    } as any

    await expect(reviewer.handle(request, next)).resolves.toBe('allowed-once')

    expect(current).toHaveBeenCalledWith(request.agent.session.events)
    expect(reviewModel).toHaveBeenCalledTimes(1)
    expect(next).not.toHaveBeenCalled()
  })
})
