import React from 'react'
import { Button, Input } from '@deepseek-ai/dsh-client-ui-primitives'
import type { AutoApproveConfig, ReviewerModel } from '../config.js'
import type { ReviewAuditEntry } from '../audit.js'
import type { AutoApproveApi, CatalogProvider, CatalogValue, StateValue } from './protocol.js'
import type { AutoApproveConfigStore } from './config-store.js'
import { formatOutcome, readinessLabel } from './presentation.js'

interface Props {
  api: AutoApproveApi
  configStore: AutoApproveConfigStore
  notifications: { setEnabled(value: boolean): void }
}

function permissionLabel(): string {
  if (typeof Notification === 'undefined') return '当前浏览器不支持系统通知'
  if (Notification.permission === 'granted') return '系统通知已允许'
  if (Notification.permission === 'denied') return '系统通知已被浏览器阻止'
  return '尚未允许系统通知'
}

function blankModel(): ReviewerModel {
  return { provider: '', model: '' }
}

export function AutoApproveSection({ api, configStore, notifications }: Props) {
  const [config, setConfig] = React.useState<AutoApproveConfig | null>(null)
  const [providers, setProviders] = React.useState<CatalogProvider[]>([])
  const [recent, setRecent] = React.useState<ReviewAuditEntry[]>([])
  const [busy, setBusy] = React.useState(false)
  const [notice, setNotice] = React.useState('')
  const [permission, setPermission] = React.useState(permissionLabel())

  const refreshAudit = React.useCallback(async () => {
    const state = await api.getState()
    setRecent(state.recent)
  }, [api])

  React.useEffect(() => {
    let disposed = false
    Promise.all([
      api.getState(),
      api.catalog(),
    ]).then(([state, catalog]) => {
      if (disposed) return
      setConfig(state.config)
      configStore.setConfig(state.config)
      setRecent(state.recent)
      setProviders(catalog.providers)
      notifications.setEnabled(state.config.browserNotifications)
    }).catch((error) => { if (!disposed) setNotice(String(error instanceof Error ? error.message : error)) })
    const timer = window.setInterval(() => { void refreshAudit().catch(() => {}) }, 5_000)
    return () => { disposed = true; window.clearInterval(timer) }
  }, [api, configStore, refreshAudit, notifications])

  const updateModel = (index: number, patch: Partial<ReviewerModel>) => {
    if (config === null) return
    const models = config.models.map((entry, current) => current === index ? { ...entry, ...patch } : entry)
    setConfig({ ...config, models })
  }

  const moveModel = (index: number, delta: number) => {
    if (config === null) return
    const target = index + delta
    if (target < 0 || target >= config.models.length) return
    const models = [...config.models]
    ;[models[index], models[target]] = [models[target], models[index]]
    setConfig({ ...config, models })
  }

  const save = async () => {
    if (config === null) return
    setBusy(true)
    setNotice('')
    try {
      const value = await api.saveConfig(config)
      setConfig(value.config)
      configStore.setConfig(value.config)
      notifications.setEnabled(value.config.browserNotifications)
      setNotice('已保存，后续审批立即使用这组设置。')
    } catch (error) {
      setNotice(String(error instanceof Error ? error.message : error))
    } finally {
      setBusy(false)
    }
  }

  const allowNotifications = async () => {
    if (typeof Notification === 'undefined') return
    const value = await Notification.requestPermission()
    setPermission(permissionLabel())
    if (value === 'granted') {
      new Notification('DSH 通知已启用', { body: '进入人工审批时会发送系统通知。', tag: 'dsh-auto-approve-test' })
    }
  }

  if (config === null) return <div className="daa-loading">正在读取自动审批设置…</div>

  return <div className="daa-page">
    <section className="daa-card daa-hero">
      <div>
        <h2>LLM 自动审批</h2>
        <p>在会话访问模式选择 <code>Auto Approve</code> 后，每个审批先交给独立审核模型；只有 <code>ask</code> 或全部模型失败时才显示人工审批。</p>
      </div>
      <label className="daa-switch">
        <input type="checkbox" checked={config.enabled} onChange={(event) => setConfig({ ...config, enabled: event.target.checked })} />
        <span>{readinessLabel(config)}</span>
      </label>
    </section>

    <section className="daa-card">
      <div className="daa-section-head">
        <div><h3>审核模型与回退顺序</h3><p>不预设模型。允许填写模型列表中没有的自定义 ID。</p></div>
        <Button variant="outline" size="sm" onClick={() => setConfig({ ...config, models: [...config.models, blankModel()] })}>添加模型</Button>
      </div>
      {config.models.length === 0 && <div className="daa-empty">尚未配置审核模型。所有审批会安全地回到人工确认。</div>}
      <datalist id="daa-providers">{providers.map((provider) => <option key={provider.id} value={provider.id}>{provider.name}</option>)}</datalist>
      {config.models.map((entry, index) => {
        const provider = providers.find((item) => item.id === entry.provider)
        const model = provider?.models.find((item) => item.id === entry.model)
        return <div className="daa-model" key={`${index}-${entry.provider}-${entry.model}`}>
          <div className="daa-order">{index + 1}</div>
          <div className="daa-fields">
            <label>供应商<Input list="daa-providers" value={entry.provider} placeholder="例如 openai-codex" onChange={(event) => updateModel(index, { provider: event.target.value, model: '', reasoningEffort: undefined })} /></label>
            <label>模型<Input list={`daa-models-${index}`} value={entry.model} placeholder="输入或选择模型 ID" onChange={(event) => updateModel(index, { model: event.target.value, reasoningEffort: undefined })} /></label>
            <datalist id={`daa-models-${index}`}>{(provider?.models ?? []).map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</datalist>
            <label>推理强度<Input list={`daa-efforts-${index}`} value={entry.reasoningEffort ?? ''} placeholder="使用模型默认值" onChange={(event) => updateModel(index, { reasoningEffort: event.target.value || undefined })} /></label>
            <datalist id={`daa-efforts-${index}`}>{(model?.reasoningEfforts ?? []).map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</datalist>
          </div>
          <div className="daa-model-actions">
            <Button size="sm" variant="ghost" disabled={index === 0} onClick={() => moveModel(index, -1)}>上移</Button>
            <Button size="sm" variant="ghost" disabled={index === config.models.length - 1} onClick={() => moveModel(index, 1)}>下移</Button>
            <Button size="sm" variant="ghost" onClick={() => setConfig({ ...config, models: config.models.filter((_, current) => current !== index) })}>移除</Button>
          </div>
        </div>
      })}
    </section>

    <section className="daa-grid">
      <div className="daa-card">
        <h3>审核限制</h3>
        <label>每个模型超时（毫秒）<Input type="number" min={1000} max={1_800_000} step={1000} value={config.modelTimeoutMs} onChange={(event) => setConfig({ ...config, modelTimeoutMs: Number(event.target.value) })} /></label>
        <label>最多只读工具轮数<Input type="number" min={0} max={32} value={config.maxToolRounds} onChange={(event) => setConfig({ ...config, maxToolRounds: Number(event.target.value) })} /></label>
      </div>
      <div className="daa-card">
        <h3>人工审批通知</h3>
        <label className="daa-check"><input type="checkbox" checked={config.browserNotifications} onChange={(event) => setConfig({ ...config, browserNotifications: event.target.checked })} />人工审批出现时通知我</label>
        <p>{permission}</p>
        <Button variant="outline" size="sm" onClick={allowNotifications}>允许并测试通知</Button>
        <small>浏览器页面处于打开状态时生效；关闭浏览器后不会后台推送。</small>
      </div>
    </section>

    <div className="daa-save-row"><Button variant="primary" disabled={busy} onClick={save}>{busy ? '保存中…' : '保存设置'}</Button>{notice && <span>{notice}</span>}</div>

    <section className="daa-card">
      <div className="daa-section-head"><div><h3>最近审核</h3><p>用于确认自动审核是否触发，不保存调用参数或完整上下文。</p></div><Button size="sm" variant="ghost" onClick={async () => { await api.clearAudit(); setRecent([]) }}>清空</Button></div>
      {recent.length === 0 ? <div className="daa-empty">还没有审核记录。</div> : <div className="daa-audit-list">{recent.map((entry) => <div className="daa-audit" key={entry.id}>
        <div><strong>{formatOutcome(entry)}</strong><span>{entry.toolName}</span></div>
        <div className="daa-audit-meta">{new Date(entry.time).toLocaleString()} · {entry.provider && entry.model ? `${entry.provider}/${entry.model}` : entry.source}{entry.failures.length > 0 ? ` · ${entry.failures.map((failure) => `${failure.provider}/${failure.model}: ${failure.category}`).join(', ')}` : ''}</div>
        <p>{entry.reason}</p>
      </div>)}</div>}
    </section>
  </div>
}
