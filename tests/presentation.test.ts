import { describe, expect, it } from 'vitest'
import { DEFAULT_CONFIG } from '../src/config.js'
import {
  autoApproveReadiness,
  formatOutcome,
  manualFallbackWarning,
  readinessLabel,
} from '../src/client/presentation.js'

describe('Auto Approve readiness presentation', () => {
  it('shows disabled, unconfigured, and configured settings states', () => {
    const disabled = { ...DEFAULT_CONFIG, enabled: false }
    const unconfigured = { ...DEFAULT_CONFIG, enabled: true, models: [] }
    const configured = { ...DEFAULT_CONFIG, enabled: true, models: [
      { provider: 'p1', model: 'm1' },
      { provider: 'p2', model: 'm2' },
    ] }

    expect(autoApproveReadiness(disabled)).toBe('disabled')
    expect(readinessLabel(disabled)).toBe('已关闭')
    expect(autoApproveReadiness(unconfigured)).toBe('unconfigured')
    expect(readinessLabel(unconfigured)).toBe('待配置：没有审核模型')
    expect(autoApproveReadiness(configured)).toBe('configured')
    expect(readinessLabel(configured)).toBe('已配置：2 个审核模型')
  })

  it('warns only when Auto Approve is selected but not ready', () => {
    const unconfigured = { ...DEFAULT_CONFIG, enabled: true, models: [] }
    const configured = { ...DEFAULT_CONFIG, enabled: true, models: [{ provider: 'p', model: 'm' }] }

    expect(manualFallbackWarning('workspace-write', unconfigured)).toBeNull()
    expect(manualFallbackWarning('auto-approve', configured)).toBeNull()
    expect(manualFallbackWarning('auto-approve', unconfigured)).toBe(
      'Auto Approve 未配置审核模型，当前所有审批仍需人工确认。',
    )
    expect(manualFallbackWarning('auto-approve', { ...unconfigured, enabled: false })).toBe(
      'Auto Approve 已关闭，当前所有审批仍需人工确认。',
    )
  })

  it('distinguishes missing configuration from unavailable reviewers in audit labels', () => {
    const base = {
      id: 1,
      time: 1,
      sessionId: 's',
      toolName: 'bash',
      source: 'reviewer-fallback' as const,
      decision: 'manual' as const,
      outcome: 'manual' as const,
      reason: 'fallback',
      failures: [],
    }

    expect(formatOutcome({ ...base, fallbackKind: 'no-reviewers-configured' })).toBe('未配置审核模型 → 人工')
    expect(formatOutcome({ ...base, fallbackKind: 'reviewers-unavailable' })).toBe('审核模型不可用 → 人工')
  })
})
