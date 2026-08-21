import React from 'react'
import type { PermissionSelect } from '@deepseek-ai/dsh-permission-presets/client'
import type { AutoApproveConfigStore } from './config-store.js'
import { manualFallbackWarning } from './presentation.js'

interface Props {
  useProjection(key: 'permissions'): PermissionSelect | undefined
  configStore: AutoApproveConfigStore
}

export function AutoApproveReadinessNotice({ useProjection, configStore }: Props) {
  const permissions = useProjection('permissions')
  const snapshot = React.useSyncExternalStore(
    configStore.subscribe,
    configStore.getSnapshot,
    configStore.getSnapshot,
  )
  const warning = manualFallbackWarning(permissions?.currentValue, snapshot.config)
  if (warning === null) return null

  return <div className="daa-composer-warning" role="status" data-auto-approve-readiness="manual" data-auto-approve-readiness-source="slot">
    <span className="daa-composer-warning-dot" aria-hidden="true" />
    <span>{warning}</span>
  </div>
}
