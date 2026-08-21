import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-settings/client'
import type {} from '@deepseek-ai/dsh-client-runtime/client'
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
import { AutoApproveReadinessNotice } from './AutoApproveReadinessNotice.js'
import { AutoApproveSection } from './AutoApproveSection.js'
import { AutoApproveConfigStore } from './config-store.js'
import { installBlankSessionReadinessNotice } from './composer-readiness-dom.js'
import { installApprovalNotifications } from './notifications.js'
import { AUTO_APPROVE_API } from './protocol.js'
import './auto-approve.css'

export const inject = ['slots', 'locale']

export async function apply(ctx: Context): Promise<() => void> {
  const notifications = installApprovalNotifications()
  const configStore = new AutoApproveConfigStore()
  const disposeBlankSessionNotice = installBlankSessionReadinessNotice(configStore)
  const scope = ctx as any
  const disposeLocale = scope.locale.register('settings.autoApprove', {
    zh: { nav: '自动审批' },
    en: { nav: 'Auto Approve' },
  })
  const t = scope.locale.bind('settings.autoApprove')
  let disposed = false
  const refreshConfig = async () => {
    const state = await AUTO_APPROVE_API.getState()
    if (disposed) return
    configStore.setConfig(state.config)
    notifications.setEnabled(state.config.browserNotifications)
  }
  void refreshConfig().catch(() => {})
  const configTimer = window.setInterval(() => { void refreshConfig().catch(() => {}) }, 5_000)
  scope.slots.inject('settings.section', () => scope.slots.register({
      name: 'settings.section',
      id: 'auto-approve',
      order: 15,
      label: () => t('nav'),
      locale: 'settings.autoApprove',
      inject: () => ({ api: AUTO_APPROVE_API, configStore, notifications }),
    }, AutoApproveSection))
  scope.slots.inject('conversation.composer.dock', () => scope.slots.register({
    name: 'conversation.composer.dock',
    id: 'auto-approve-readiness',
    order: -100,
    inject: () => ({ configStore }),
  }, AutoApproveReadinessNotice))
  return () => {
    disposed = true
    window.clearInterval(configTimer)
    disposeBlankSessionNotice()
    notifications.dispose()
    disposeLocale()
  }
}
