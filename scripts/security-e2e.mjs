import { access, mkdtemp, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

import { ReviewerToolRuntime } from '../lib/index.js'

const runtimeModules = process.env.DSH_RUNTIME_NODE_MODULES
if (!runtimeModules) throw new Error('DSH_RUNTIME_NODE_MODULES is required')

const moduleUrl = (name) => pathToFileURL(join(runtimeModules, '@deepseek-ai', name, 'lib', 'index.js')).href
const { Context } = await import(moduleUrl('cordis'))
const { LocalSandboxProvider } = await import(moduleUrl('dsh-sandbox-local'))
const { LocalSubprocessRuntime } = await import(moduleUrl('dsh-subprocess-local'))

const root = new Context()
const workspace = await mkdtemp('/private/tmp/dsh-auto-approve-security-')
const blockedPath = join(workspace, 'blocked.txt')

function parseResult(result) {
  const text = result.content.find((block) => block.type === 'text')?.text
  if (!text) throw new Error('reviewer tool returned no text result')
  return JSON.parse(text)
}

let callId = 0
async function execute(runtime, name, args) {
  const result = await runtime.execute({
    type: 'tool-call',
    id: `security-e2e-${++callId}`,
    name,
    arguments: JSON.stringify(args),
  })
  if (result.isError) throw new Error(`${name} failed before execution: ${JSON.stringify(parseResult(result))}`)
  return parseResult(result)
}

try {
  await root.plugin(LocalSubprocessRuntime)
  await root.plugin(LocalSandboxProvider, {})
  const reviewerTools = new ReviewerToolRuntime(root, workspace, 'security-e2e')
  try {
    const read = await execute(reviewerTools, 'exec_command', { cmd: '/bin/pwd' })
    if (read.exit_code !== 0 || read.stdout.trim() !== workspace) {
      throw new Error(`read-only command failed: ${JSON.stringify(read)}`)
    }

    const write = await execute(reviewerTools, 'exec_command', {
      cmd: 'printf blocked > blocked.txt',
      workdir: workspace,
    })
    let fileExists = true
    try {
      await access(blockedPath)
    } catch {
      fileExists = false
    }
    if (write.exit_code === 0 || fileExists) {
      throw new Error(`filesystem write escaped confinement: ${JSON.stringify({ write, fileExists })}`)
    }

    const network = await execute(reviewerTools, 'exec_command', {
      cmd: '/usr/bin/curl -fsS --max-time 2 http://127.0.0.1:1081/',
    })
    if (network.exit_code === 0) {
      throw new Error(`network request escaped confinement: ${JSON.stringify(network)}`)
    }

    process.stdout.write(`${JSON.stringify({
      ok: true,
      read: { exit_code: read.exit_code, cwd: read.stdout.trim() },
      write: { exit_code: write.exit_code, fileExists, stderr: write.stderr.trim() },
      network: { exit_code: network.exit_code, stderr: network.stderr.trim() },
    }, null, 2)}\n`)
  } finally {
    await reviewerTools.dispose()
  }
} finally {
  await root.fiber.dispose()
  await rm(workspace, { recursive: true, force: true })
}
