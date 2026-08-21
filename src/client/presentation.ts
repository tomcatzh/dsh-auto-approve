import type { ReviewAuditEntry } from '../audit.js'
import type { AutoApproveConfig } from '../config.js'

export type AutoApproveReadiness = 'disabled' | 'unconfigured' | 'configured'

export function autoApproveReadiness(config: AutoApproveConfig): AutoApproveReadiness {
  if (!config.enabled) return 'disabled'
  return config.models.length === 0 ? 'unconfigured' : 'configured'
}

export function readinessLabel(config: AutoApproveConfig): string {
  const readiness = autoApproveReadiness(config)
  if (readiness === 'disabled') return '已关闭'
  if (readiness === 'unconfigured') return '待配置：没有审核模型'
  return `已配置：${config.models.length} 个审核模型`
}

export function manualFallbackWarning(currentPreset: string | undefined, config: AutoApproveConfig | null): string | null {
  if (currentPreset !== 'auto-approve' || config === null) return null
  const readiness = autoApproveReadiness(config)
  if (readiness === 'disabled') return 'Auto Approve 已关闭，当前所有审批仍需人工确认。'
  if (readiness === 'unconfigured') return 'Auto Approve 未配置审核模型，当前所有审批仍需人工确认。'
  return null
}

export function formatOutcome(entry: ReviewAuditEntry): string {
  if (entry.source === 'reviewer-fallback') {
    return entry.fallbackKind === 'no-reviewers-configured'
      ? '未配置审核模型 → 人工'
      : '审核模型不可用 → 人工'
  }
  if (entry.source === 'disabled') return '自动审核关闭 → 人工'
  if (entry.decision === 'allow') return '自动允许一次'
  if (entry.decision === 'deny') return '自动拒绝'
  return '交给人工'
}
