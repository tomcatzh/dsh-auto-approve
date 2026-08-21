import type { AutoApproveConfig } from '../config.js'
import type { ReviewAuditEntry } from '../audit.js'

export interface CatalogModel {
  id: string
  name: string
  reasoningEfforts: Array<{ id: string; name: string }>
}

export interface CatalogProvider {
  id: string
  name: string
  models: CatalogModel[]
}

export interface StateValue {
  ok: true
  config: AutoApproveConfig
  recent: ReviewAuditEntry[]
}

export interface CatalogValue {
  ok: true
  providers: CatalogProvider[]
}

export interface AutoApproveApi {
  getState(): Promise<StateValue>
  catalog(): Promise<CatalogValue>
  saveConfig(config: AutoApproveConfig): Promise<{ ok: true; config: AutoApproveConfig }>
  clearAudit(): Promise<{ ok: true }>
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`/__dsh-auto-approve${path}`, {
    ...init,
    headers: { ...(init?.body === undefined ? {} : { 'content-type': 'application/json' }), ...init?.headers },
  })
  const value = await response.json() as { ok?: boolean; error?: string }
  if (!response.ok || value.ok !== true) throw new Error(typeof value.error === 'string' ? value.error : `request failed (${response.status})`)
  return value as T
}

export const AUTO_APPROVE_API: AutoApproveApi = {
  getState: () => request<StateValue>('/state'),
  catalog: () => request<CatalogValue>('/catalog'),
  saveConfig: (config) => request('/config', { method: 'POST', body: JSON.stringify(config) }),
  clearAudit: () => request('/audit/clear', { method: 'POST', body: '{}' }),
}
