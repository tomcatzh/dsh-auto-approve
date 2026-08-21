import type { Context } from '@deepseek-ai/cordis'
import type { SettingsNamespace } from '@deepseek-ai/dsh-settings'
import type {} from '@deepseek-ai/dsh-agent'
import type {} from '@deepseek-ai/dsh-attachment'
import type {} from '@deepseek-ai/dsh-llm'
import type {} from '@deepseek-ai/dsh-sandbox'
import type {} from '@deepseek-ai/dsh-subprocess'
import type {} from '@deepseek-ai/dsh-user-approval'
import { ReviewAuditLog } from './audit.js'
import { AutoApproveSettingsSchema, DEFAULT_CONFIG, validateConfig, type AutoApproveConfig } from './config.js'
import { registerHttpApi } from './http-api.js'
import { ApprovalReviewer } from './reviewer.js'

export const name = 'dsh-auto-approve'
export const inject = ['approval', 'permissionPresets', 'llm', 'settings', 'sandbox', 'subprocess', 'attachments', 'webServer', 'webRuntime']
export const SETTINGS_NAMESPACE = 'auto-approve' as SettingsNamespace

export function apply(ctx: Context): void {
  const settings = ctx.settings.register<AutoApproveConfig>(SETTINGS_NAMESPACE, AutoApproveSettingsSchema, {
    base: DEFAULT_CONFIG,
    applies: 'live',
    validate: validateConfig,
  })
  const audit = new ReviewAuditLog()
  ctx.effect(() => registerHttpApi(ctx, settings, audit), 'dsh-auto-approve: settings API')
  const reviewer = new ApprovalReviewer(ctx, () => settings.get(), audit)
  ctx.on('approval/request', (request, next) => reviewer.handle(request, next), { prepend: true })
  ctx.logger('dsh-auto-approve').info('LLM approval reviewer loaded; configured models: %d', settings.get().models.length)
}

export { AUTO_APPROVE_PERMISSION_PRESET, ApprovalReviewer, callReviewerModel, requestUsesAutoApprove } from './reviewer.js'
export { parseReviewVerdict } from './decision.js'
export { REVIEWER_SYSTEM_PROMPT } from './prompt.js'
export { buildReviewEnvelope, findPendingArguments } from './context.js'
export { ReviewerToolRuntime, REVIEWER_TOOL_SCHEMAS } from './reviewer-tools.js'
export type { AutoApproveConfig, ReviewerModel } from './config.js'
