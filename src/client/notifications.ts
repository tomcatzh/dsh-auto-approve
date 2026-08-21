export interface NotificationController {
  setEnabled(value: boolean): void
  dispose(): void
}

function approvalNodes(root: ParentNode): Element[] {
  const values = [...root.querySelectorAll('[data-approval-key]')]
  if (root instanceof Element && root.matches('[data-approval-key]')) values.unshift(root)
  return values
}

export function installApprovalNotifications(documentRef: Document = document): NotificationController {
  let enabled = true
  const seen = new Set<string>()
  const notify = (element: Element) => {
    const key = element.getAttribute('data-approval-key')
    if (!key || seen.has(key)) return
    seen.add(key)
    if (seen.size > 200) seen.delete(seen.values().next().value as string)
    if (!enabled || typeof Notification === 'undefined' || Notification.permission !== 'granted') return
    const body = (element.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 180) || '有一项操作需要你确认。'
    const notification = new Notification('DSH 等待审批', {
      body,
      tag: `dsh-approval-${key}`,
      requireInteraction: true,
    })
    notification.onclick = () => {
      window.focus()
      element.scrollIntoView({ behavior: 'smooth', block: 'center' })
      notification.close()
    }
  }
  const scan = (root: ParentNode) => approvalNodes(root).forEach(notify)
  scan(documentRef)
  const observer = new MutationObserver((mutations) => {
    for (const mutation of mutations) {
      for (const node of mutation.addedNodes) {
        if (node instanceof Element) scan(node)
      }
    }
  })
  observer.observe(documentRef.documentElement, { childList: true, subtree: true })
  return {
    setEnabled(value) { enabled = value },
    dispose() { observer.disconnect() },
  }
}
