import z from '@deepseek-ai/schemastery'

export interface ReviewerModel {
  provider: string
  model: string
  reasoningEffort?: string
}

export interface AutoApproveConfig {
  enabled: boolean
  models: ReviewerModel[]
  modelTimeoutMs: number
  maxToolRounds: number
  browserNotifications: boolean
}

export const DEFAULT_CONFIG: AutoApproveConfig = Object.freeze({
  enabled: true,
  models: [],
  modelTimeoutMs: 120_000,
  maxToolRounds: 8,
  browserNotifications: true,
})

const reviewerModelSchema = z.object({
  provider: z.string().required(),
  model: z.string().required(),
  reasoningEffort: z.string(),
})

export const AutoApproveSettingsSchema: z<AutoApproveConfig> = z.object({
  enabled: z.boolean().default(DEFAULT_CONFIG.enabled),
  models: z.array(reviewerModelSchema).default([]),
  modelTimeoutMs: z.number().step(1).min(1_000).max(30 * 60_000).default(DEFAULT_CONFIG.modelTimeoutMs),
  maxToolRounds: z.number().step(1).min(0).max(32).default(DEFAULT_CONFIG.maxToolRounds),
  browserNotifications: z.boolean().default(DEFAULT_CONFIG.browserNotifications),
})

export function validateConfig(config: AutoApproveConfig): void {
  const seen = new Set<string>()
  for (const [index, entry] of config.models.entries()) {
    if (entry.provider.trim() === '' || entry.model.trim() === '') {
      throw new Error(`auto-approve: reviewer model ${index + 1} requires provider and model`)
    }
    const key = `${entry.provider}\0${entry.model}\0${entry.reasoningEffort ?? ''}`
    if (seen.has(key)) throw new Error(`auto-approve: duplicate reviewer model ${entry.provider}/${entry.model}`)
    seen.add(key)
  }
}

export function normalizeConfig(input: AutoApproveConfig): AutoApproveConfig {
  const value: AutoApproveConfig = {
    enabled: input.enabled,
    models: input.models.map((entry) => ({
      provider: entry.provider.trim(),
      model: entry.model.trim(),
      ...(entry.reasoningEffort?.trim() ? { reasoningEffort: entry.reasoningEffort.trim() } : {}),
    })),
    modelTimeoutMs: input.modelTimeoutMs,
    maxToolRounds: input.maxToolRounds,
    browserNotifications: input.browserNotifications,
  }
  validateConfig(value)
  return value
}
