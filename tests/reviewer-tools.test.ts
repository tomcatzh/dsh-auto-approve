import { describe, expect, it } from 'vitest'
import { addDarwinNetworkDeny, REVIEWER_TOOL_SCHEMAS } from '../src/reviewer-tools.js'

describe('reviewer tool confinement', () => {
  it('combines filesystem and network policy in one Seatbelt invocation', () => {
    const wrapped = addDarwinNetworkDeny([
      'sandbox-exec',
      '-p',
      '(version 1) (allow default) (deny file-write*)',
      '--',
      '/bin/bash',
      '-lc',
      '/bin/pwd',
    ])

    expect(wrapped).toEqual([
      'sandbox-exec',
      '-p',
      '(version 1) (allow default) (deny file-write*) (deny network*)',
      '--',
      '/bin/bash',
      '-lc',
      '/bin/pwd',
    ])
    expect(wrapped.filter((value) => value.endsWith('sandbox-exec'))).toHaveLength(1)
  })

  it('fails closed for a non-Seatbelt filesystem sandbox', () => {
    expect(() => addDarwinNetworkDeny(['bwrap', '--ro-bind', '/', '/', '--', '/bin/bash']))
      .toThrow('cannot be combined')
  })

  it('exposes only the three approved read-only tools', () => {
    expect(REVIEWER_TOOL_SCHEMAS.map((tool) => tool.name)).toEqual([
      'exec_command',
      'write_stdin',
      'view_image',
    ])
  })
})
