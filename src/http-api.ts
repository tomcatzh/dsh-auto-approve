import type { IncomingMessage, ServerResponse } from 'node:http'
import type { Context } from '@deepseek-ai/cordis'
import type { SettingsScope } from '@deepseek-ai/dsh-settings'
import type {} from '@deepseek-ai/dsh-host-webserver'
import type { WebRuntimeValues } from '@deepseek-ai/dsh-web-app'
import type { AutoApproveConfig } from './config.js'
import { normalizeConfig } from './config.js'
import type { ReviewAuditLog } from './audit.js'

declare module '@deepseek-ai/cordis' {
  interface Context { webRuntime: WebRuntimeValues }
}

export const API_ROOT = '/__dsh-auto-approve'
const MAX_BODY_BYTES = 256 * 1024

function authority(value: string): URL | undefined {
  try { return new URL(`http://${value}`) } catch { return undefined }
}

function explicitPort(source: string, parsed: URL): string {
  if (parsed.port !== '') return parsed.port
  try { return new URL(`https://${source}`).port } catch { return '' }
}

function loopback(hostname: string): boolean {
  if (hostname === 'localhost' || hostname === '[::1]') return true
  const octets = hostname.split('.')
  return octets.length === 4 && octets[0] === '127'
    && octets.every((part) => /^\d{1,3}$/.test(part) && Number(part) <= 255)
}

function trustedHost(source: string, host: URL, entries: readonly string[]): boolean {
  const hostPort = explicitPort(source, host)
  return entries.some((entry) => {
    const candidate = authority(entry)
    if (candidate === undefined) return false
    const candidatePort = explicitPort(entry, candidate)
    const canonical = candidatePort === '' ? candidate.hostname : `${candidate.hostname}:${candidatePort}`
    if (canonical !== entry.toLowerCase()) return false
    return candidatePort === ''
      ? candidate.hostname === host.hostname
      : candidate.hostname === host.hostname && candidatePort === hostPort
  })
}

export function isTrustedRequest(request: Pick<IncomingMessage, 'headers'>, trustedHosts: readonly string[]): boolean {
  const source = request.headers.host
  if (typeof source !== 'string') return false
  const host = authority(source)
  if (host === undefined || (!loopback(host.hostname) && !trustedHost(source, host, trustedHosts))) return false
  if (request.headers['sec-fetch-site'] === 'cross-site') return false
  const origin = request.headers.origin
  if (origin === undefined) return true
  if (typeof origin !== 'string' || origin === 'null') return false
  try { return new URL(origin).host === host.host } catch { return false }
}

function writeJson(res: ServerResponse, status: number, value: unknown): void {
  const body = JSON.stringify(value)
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': String(Buffer.byteLength(body)),
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
  })
  res.end(body)
}

async function readJson(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = []
  let bytes = 0
  for await (const chunk of req) {
    const value = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
    bytes += value.byteLength
    if (bytes > MAX_BODY_BYTES) throw new Error('request body is too large')
    chunks.push(value)
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'))
}

async function catalog(ctx: Context) {
  const providers = ctx.llm.listProviders()
  return Promise.all(providers.map(async (provider) => {
    let models: Array<{ id: string; name: string; reasoningEfforts: Array<{ id: string; name: string }> }> = []
    try {
      const listed = await ctx.llm.listModels(provider.id)
      models = await Promise.all(listed.map(async (model) => {
        try {
          const resolved = await ctx.llm.resolveModelInfo(provider.id, model.id)
          return {
            id: model.id, name: model.name,
            reasoningEfforts: (resolved.reasoning?.efforts ?? []).map((effort) => ({ id: String(effort.id), name: effort.name })),
          }
        } catch { return { id: model.id, name: model.name, reasoningEfforts: [] } }
      }))
    } catch { /* Catalogs are advisory; custom model ids stay valid. */ }
    return { id: provider.id, name: provider.name, models }
  }))
}

export function registerHttpApi(
  ctx: Context,
  settings: SettingsScope<AutoApproveConfig>,
  audit: ReviewAuditLog,
): () => void {
  return ctx.webServer.register({
    kind: 'prefix',
    path: API_ROOT,
    handler: async (req, res) => {
      if (!isTrustedRequest(req, ctx.webRuntime.trustedHosts)) {
        writeJson(res, 403, { ok: false, error: 'forbidden' })
        return
      }
      const url = new URL(req.url ?? '/', 'http://dsh.internal')
      try {
        if (req.method === 'GET' && url.pathname === `${API_ROOT}/state`) {
          writeJson(res, 200, { ok: true, config: settings.get(), recent: audit.list() })
          return
        }
        if (req.method === 'GET' && url.pathname === `${API_ROOT}/catalog`) {
          writeJson(res, 200, { ok: true, providers: await catalog(ctx) })
          return
        }
        if (req.method === 'POST' && url.pathname === `${API_ROOT}/config`) {
          const value = readConfig(await readJson(req))
          await settings.replace(value)
          writeJson(res, 200, { ok: true, config: settings.get() })
          return
        }
        if (req.method === 'POST' && url.pathname === `${API_ROOT}/audit/clear`) {
          audit.clear()
          writeJson(res, 200, { ok: true })
          return
        }
        writeJson(res, 404, { ok: false, error: 'not found' })
      } catch (error) {
        writeJson(res, 400, { ok: false, error: error instanceof Error ? error.message : String(error) })
      }
    },
  })
}

function readConfig(value: unknown): AutoApproveConfig {
  if (value === null || Array.isArray(value) || typeof value !== 'object') throw new Error('config must be an object')
  const record = value as Record<string, unknown>
  const keys = Object.keys(record).sort()
  if (keys.join(',') !== 'browserNotifications,enabled,maxToolRounds,modelTimeoutMs,models') throw new Error('config has invalid fields')
  if (typeof record.enabled !== 'boolean' || typeof record.browserNotifications !== 'boolean') throw new Error('config booleans are invalid')
  if (!Number.isInteger(record.modelTimeoutMs) || !Number.isInteger(record.maxToolRounds)) throw new Error('config limits are invalid')
  if (!Array.isArray(record.models)) throw new Error('models must be an array')
  const models = record.models.map((entry) => {
    if (entry === null || Array.isArray(entry) || typeof entry !== 'object') throw new Error('model entry must be an object')
    const model = entry as Record<string, unknown>
    const allowed = new Set(['provider', 'model', 'reasoningEffort'])
    if (Object.keys(model).some((key) => !allowed.has(key))) throw new Error('model entry has invalid fields')
    if (typeof model.provider !== 'string' || typeof model.model !== 'string') throw new Error('model entry is invalid')
    if (model.reasoningEffort !== undefined && typeof model.reasoningEffort !== 'string') throw new Error('reasoning effort is invalid')
    return { provider: model.provider, model: model.model, ...(model.reasoningEffort === undefined ? {} : { reasoningEffort: model.reasoningEffort }) }
  })
  return normalizeConfig({
    enabled: record.enabled,
    browserNotifications: record.browserNotifications,
    modelTimeoutMs: record.modelTimeoutMs as number,
    maxToolRounds: record.maxToolRounds as number,
    models,
  })
}
