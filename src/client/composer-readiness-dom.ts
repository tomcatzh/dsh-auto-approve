import type { AutoApproveConfigStore } from './config-store.js'
import { manualFallbackWarning } from './presentation.js'

function autoApproveButton(documentRef: Document): HTMLButtonElement | undefined {
  return [...documentRef.querySelectorAll('button')].find((button) => button.textContent?.trim() === 'Auto Approve')
}

function composerRoot(button: HTMLButtonElement): HTMLElement | undefined {
  let current: HTMLElement | null = button.parentElement
  while (current !== null && current.querySelector('textarea') === null) current = current.parentElement
  return current?.parentElement ?? undefined
}

function createWarning(documentRef: Document): HTMLDivElement {
  const root = documentRef.createElement('div')
  root.className = 'daa-composer-warning'
  root.setAttribute('role', 'status')
  root.dataset.autoApproveReadiness = 'manual'
  root.dataset.autoApproveReadinessSource = 'blank-session-fallback'
  const dot = documentRef.createElement('span')
  dot.className = 'daa-composer-warning-dot'
  dot.setAttribute('aria-hidden', 'true')
  const text = documentRef.createElement('span')
  root.append(dot, text)
  return root
}

export function installBlankSessionReadinessNotice(
  configStore: AutoApproveConfigStore,
  documentRef: Document = document,
): () => void {
  let fallback: HTMLDivElement | undefined
  let queued = false
  const sync = () => {
    queued = false
    const slotNotice = documentRef.querySelector('[data-auto-approve-readiness-source="slot"]')
    if (slotNotice !== null) {
      fallback?.remove()
      fallback = undefined
      return
    }
    const button = autoApproveButton(documentRef)
    const warning = manualFallbackWarning(button === undefined ? undefined : 'auto-approve', configStore.getSnapshot().config)
    const target = button === undefined ? undefined : composerRoot(button)
    if (warning === null || target === undefined) {
      fallback?.remove()
      fallback = undefined
      return
    }
    if (fallback === undefined || !fallback.isConnected) fallback = createWarning(documentRef)
    const text = fallback.lastElementChild
    if (text !== null && text.textContent !== warning) text.textContent = warning
    if (fallback.parentElement !== target) target.append(fallback)
  }
  const schedule = () => {
    if (queued) return
    queued = true
    queueMicrotask(sync)
  }
  const observer = new MutationObserver(schedule)
  observer.observe(documentRef.documentElement, { childList: true, subtree: true, characterData: true })
  const unsubscribe = configStore.subscribe(schedule)
  schedule()
  return () => {
    observer.disconnect()
    unsubscribe()
    fallback?.remove()
  }
}
