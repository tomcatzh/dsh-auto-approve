import { readFile, stat } from 'node:fs/promises'
import { basename, isAbsolute, resolve } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import type { ContentBlock, ImageBlock, ToolCallBlock, ToolSchema } from '@deepseek-ai/dsh-llm'
import type { ImageMediaType } from '@deepseek-ai/dsh-attachment'
import type { SessionId } from '@deepseek-ai/dsh-session'
import type { SubprocessHandle, SubprocessOutcome } from '@deepseek-ai/dsh-subprocess'
import type {} from '@deepseek-ai/dsh-sandbox'
import type {} from '@deepseek-ai/dsh-subprocess'
import type {} from '@deepseek-ai/dsh-attachment'

const NETWORK_DENY_FORM = '(deny network*)'
const MAX_OUTPUT_CHARS = 200_000
const COLLECT_BYTES = 512_000
const MAX_IMAGE_BYTES = 32 * 1024 * 1024

export const REVIEWER_TOOL_SCHEMAS: ToolSchema[] = [
  {
    name: 'exec_command',
    description: 'Run a local command for read-only verification. Filesystem writes and all network access are denied by the host. Returns output and, for a still-running process, a session_id.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      required: ['cmd'],
      properties: {
        cmd: { type: 'string', minLength: 1 },
        workdir: { type: 'string', minLength: 1 },
        yield_time_ms: { type: 'integer', minimum: 0, maximum: 30_000 },
        max_output_chars: { type: 'integer', minimum: 1, maximum: MAX_OUTPUT_CHARS },
      },
    },
  },
  {
    name: 'write_stdin',
    description: 'Write characters to, or poll, a still-running read-only exec_command session.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      required: ['session_id'],
      properties: {
        session_id: { type: 'string', minLength: 1 },
        chars: { type: 'string' },
        yield_time_ms: { type: 'integer', minimum: 0, maximum: 30_000 },
        max_output_chars: { type: 'integer', minimum: 1, maximum: MAX_OUTPUT_CHARS },
      },
    },
  },
  {
    name: 'view_image',
    description: 'Load and visually inspect one local raster image. The file is read only and its actual encoded type is verified.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      required: ['path'],
      properties: { path: { type: 'string', minLength: 1 } },
    },
  },
]

interface RunningProcess {
  handle: SubprocessHandle
  stdoutOffset: number
  stderrOffset: number
  settled: boolean
  outcome?: SubprocessOutcome
  failure?: unknown
}

interface ToolExecutionResult {
  content: ContentBlock[]
  isError: boolean
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && !Array.isArray(value) && typeof value === 'object'
}

function exactKeys(record: Record<string, unknown>, required: string[], optional: string[]): void {
  const allowed = new Set([...required, ...optional])
  for (const key of Object.keys(record)) {
    if (!allowed.has(key)) throw new Error(`unexpected argument ${key}`)
  }
  for (const key of required) {
    if (!(key in record)) throw new Error(`missing argument ${key}`)
  }
}

function optionalInteger(record: Record<string, unknown>, key: string, fallback: number, min: number, max: number): number {
  const value = record[key]
  if (value === undefined) return fallback
  if (!Number.isInteger(value) || (value as number) < min || (value as number) > max) {
    throw new Error(`${key} must be an integer from ${min} to ${max}`)
  }
  return value as number
}

function requiredString(record: Record<string, unknown>, key: string): string {
  const value = record[key]
  if (typeof value !== 'string' || value.length === 0) throw new Error(`${key} must be a non-empty string`)
  return value
}

function optionalString(record: Record<string, unknown>, key: string): string | undefined {
  const value = record[key]
  if (value === undefined) return undefined
  if (typeof value !== 'string') throw new Error(`${key} must be a string`)
  return value
}

function crop(value: string, max: number): { text: string; truncated: boolean } {
  if (value.length <= max) return { text: value, truncated: false }
  return { text: value.slice(value.length - max), truncated: true }
}

function textResult(value: unknown): ContentBlock[] {
  return [{ type: 'text', text: JSON.stringify(value) }]
}

function detectMediaType(data: Uint8Array): ImageMediaType | undefined {
  if (data.length >= 8 && data[0] === 0x89 && data[1] === 0x50 && data[2] === 0x4e && data[3] === 0x47 && data[4] === 0x0d && data[5] === 0x0a && data[6] === 0x1a && data[7] === 0x0a) return 'image/png'
  if (data.length >= 3 && data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff) return 'image/jpeg'
  if (data.length >= 6) {
    const signature = Buffer.from(data.subarray(0, 6)).toString('ascii')
    if (signature === 'GIF87a' || signature === 'GIF89a') return 'image/gif'
  }
  if (data.length >= 12 && Buffer.from(data.subarray(0, 4)).toString('ascii') === 'RIFF' && Buffer.from(data.subarray(8, 12)).toString('ascii') === 'WEBP') return 'image/webp'
  return undefined
}

export function addDarwinNetworkDeny(argv: readonly string[]): string[] {
  if (argv.length < 4 || basename(argv[0]) !== 'sandbox-exec' || argv[1] !== '-p' || typeof argv[2] !== 'string') {
    throw new Error('reviewer network confinement cannot be combined with the selected filesystem sandbox')
  }
  return [argv[0], '-p', `${argv[2]} ${NETWORK_DENY_FORM}`, ...argv.slice(3)]
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolveSleep) => {
    const timer = setTimeout(resolveSleep, ms)
    timer.unref?.()
  })
}

export class ReviewerToolRuntime {
  private readonly processes = new Map<string, RunningProcess>()
  private nextId = 1

  constructor(
    private readonly ctx: Context,
    private readonly workspaceRoot: string,
    private readonly sessionId: SessionId,
  ) {}

  async execute(call: ToolCallBlock): Promise<ToolExecutionResult> {
    let args: unknown
    try {
      args = JSON.parse(call.arguments)
    } catch {
      throw new Error(`${call.name}: arguments are not valid JSON`)
    }
    if (!isRecord(args)) throw new Error(`${call.name}: arguments must be an object`)
    try {
      if (call.name === 'exec_command') return { content: await this.execCommand(args), isError: false }
      if (call.name === 'write_stdin') return { content: await this.writeStdin(args), isError: false }
      if (call.name === 'view_image') return { content: await this.viewImage(args), isError: false }
      throw new Error(`unknown reviewer tool ${call.name}`)
    } catch (error) {
      if (call.name !== 'exec_command' && call.name !== 'write_stdin' && call.name !== 'view_image') throw error
      return {
        content: textResult({ error: error instanceof Error ? error.message : String(error) }),
        isError: true,
      }
    }
  }

  private async execCommand(args: Record<string, unknown>): Promise<ContentBlock[]> {
    exactKeys(args, ['cmd'], ['workdir', 'yield_time_ms', 'max_output_chars'])
    const cmd = requiredString(args, 'cmd')
    const requestedWorkdir = optionalString(args, 'workdir')
    const cwd = requestedWorkdir === undefined
      ? this.workspaceRoot
      : isAbsolute(requestedWorkdir) ? requestedWorkdir : resolve(this.workspaceRoot, requestedWorkdir)
    const yieldMs = optionalInteger(args, 'yield_time_ms', 10_000, 0, 30_000)
    const maxChars = optionalInteger(args, 'max_output_chars', 40_000, 1, MAX_OUTPUT_CHARS)
    const confined = this.ctx.sandbox.confine(['/bin/bash', '-lc', cmd], {
      mode: 'read-only',
      workspaceRoot: this.workspaceRoot,
      sessionId: this.sessionId,
    })
    if (confined.enforcement !== 'full') throw new Error('read-only sandbox enforcement is not complete')
    if (process.platform !== 'darwin') throw new Error('reviewer network confinement is unavailable on this host')
    const handle = this.ctx.subprocess.spawn({
      argv: addDarwinNetworkDeny(confined.argv),
      cwd,
      stdio: {
        stdin: 'pipe',
        stdout: { maxBytes: COLLECT_BYTES },
        stderr: { maxBytes: COLLECT_BYTES },
      },
      graceMs: 1_000,
      env: {
        HTTP_PROXY: undefined,
        HTTPS_PROXY: undefined,
        ALL_PROXY: undefined,
        http_proxy: undefined,
        https_proxy: undefined,
        all_proxy: undefined,
      },
    })
    const id = `review-${this.nextId++}`
    const running: RunningProcess = { handle, stdoutOffset: 0, stderrOffset: 0, settled: false }
    this.processes.set(id, running)
    void handle.done.then(
      (outcome) => { running.settled = true; running.outcome = outcome },
      (failure) => { running.settled = true; running.failure = failure },
    )
    if (yieldMs > 0) await Promise.race([handle.done.catch(() => undefined), sleep(yieldMs)])
    return this.readProcess(id, running, maxChars)
  }

  private async writeStdin(args: Record<string, unknown>): Promise<ContentBlock[]> {
    exactKeys(args, ['session_id'], ['chars', 'yield_time_ms', 'max_output_chars'])
    const id = requiredString(args, 'session_id')
    const running = this.processes.get(id)
    if (running === undefined) throw new Error(`unknown or completed session ${id}`)
    const chars = optionalString(args, 'chars')
    if (chars !== undefined && chars.length > 0) {
      if (running.handle.stdin === undefined || running.handle.stdin.destroyed) throw new Error(`session ${id} stdin is closed`)
      await new Promise<void>((resolveWrite, rejectWrite) => {
        running.handle.stdin!.write(chars, (error) => error ? rejectWrite(error) : resolveWrite())
      })
    }
    const yieldMs = optionalInteger(args, 'yield_time_ms', chars === undefined ? 5_000 : 250, 0, 30_000)
    const maxChars = optionalInteger(args, 'max_output_chars', 40_000, 1, MAX_OUTPUT_CHARS)
    if (yieldMs > 0 && !running.settled) await Promise.race([running.handle.done.catch(() => undefined), sleep(yieldMs)])
    return this.readProcess(id, running, maxChars)
  }

  private readProcess(id: string, running: RunningProcess, maxChars: number): ContentBlock[] {
    const stdout = running.handle.collected.stdout?.readFrom(running.stdoutOffset)
    const stderr = running.handle.collected.stderr?.readFrom(running.stderrOffset)
    if (stdout !== undefined) running.stdoutOffset = stdout.nextOffset
    if (stderr !== undefined) running.stderrOffset = stderr.nextOffset
    const stdoutText = crop(stdout?.text ?? '', maxChars)
    const stderrText = crop(stderr?.text ?? '', maxChars)
    if (running.settled) this.processes.delete(id)
    return textResult({
      session_id: running.settled ? null : id,
      running: !running.settled,
      exit_code: running.outcome?.exitCode ?? null,
      signal: running.outcome?.signal ?? null,
      stdout: stdoutText.text,
      stderr: stderrText.text,
      truncated: Boolean(stdout?.lossy || stderr?.lossy || stdoutText.truncated || stderrText.truncated),
      ...(running.failure === undefined ? {} : { error: running.failure instanceof Error ? running.failure.message : String(running.failure) }),
    })
  }

  private async viewImage(args: Record<string, unknown>): Promise<ContentBlock[]> {
    exactKeys(args, ['path'], [])
    const requested = requiredString(args, 'path')
    const path = isAbsolute(requested) ? requested : resolve(this.workspaceRoot, requested)
    const info = await stat(path)
    if (!info.isFile()) throw new Error('image path is not a regular file')
    if (info.size > MAX_IMAGE_BYTES) throw new Error(`image exceeds ${MAX_IMAGE_BYTES} bytes`)
    const data = await readFile(path)
    const mediaType = detectMediaType(data)
    if (mediaType === undefined) throw new Error('unsupported or invalid raster image')
    const attachment = await this.ctx.attachments.saveImage({ data, mediaType, name: basename(path) })
    const image: ImageBlock = { type: 'image', attachment }
    return [
      { type: 'text', text: JSON.stringify({ name: basename(path), mediaType, bytes: data.byteLength }) },
      image,
    ]
  }

  async dispose(): Promise<void> {
    const active = [...this.processes.values()]
    this.processes.clear()
    for (const process of active) process.handle.terminate()
    await Promise.allSettled(active.map((process) => process.handle.waitForExit()))
  }
}
