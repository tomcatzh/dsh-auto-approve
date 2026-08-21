import type { AutoApproveConfig } from '../config.js'

export interface AutoApproveConfigSnapshot {
  config: AutoApproveConfig | null
}

export class AutoApproveConfigStore {
  private snapshot: AutoApproveConfigSnapshot = Object.freeze({ config: null })
  private readonly listeners = new Set<() => void>()

  getSnapshot = (): AutoApproveConfigSnapshot => this.snapshot

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  setConfig(config: AutoApproveConfig): void {
    this.snapshot = Object.freeze({ config })
    for (const listener of this.listeners) listener()
  }
}
