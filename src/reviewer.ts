import type { Context } from '@deepseek-ai/cordis'
import {
  type ContentBlock,
  type FinishReason,
  type Message,
  type StreamChunk,
  type ToolCallBlock,
} from '@deepseek-ai/dsh-llm'
import type { ApprovalOutcome, ApprovalRequest } from '@deepseek-ai/dsh-user-approval'
import type {} from '@deepseek-ai/dsh-llm'
import { type AutoApproveConfig, type ReviewerModel } from './config.js'
import { buildReviewEnvelope } from './context.js'
import { parseReviewVerdict, type ReviewVerdict } from './decision.js'
import { REVIEWER_SYSTEM_PROMPT } from './prompt.js'
import { REVIEWER_TOOL_SCHEMAS, ReviewerToolRuntime } from './reviewer-tools.js'
import { ReviewAuditLog, type ReviewFailureView } from './audit.js'

export interface ReviewAttemptSuccess {
  kind: 'decision'
  verdict: ReviewVerdict
  model: ReviewerModel
}

export interface ReviewAttemptFallback {
  kind: 'fallback'
  failures: ReviewFailureView[]
}

export type ReviewResult = ReviewAttemptSuccess | ReviewAttemptFallback

export interface ReviewerDeps {
  reviewModel?: (
    ctx: Context,
    model: ReviewerModel,
    request: ApprovalRequest,
    config: AutoApproveConfig,
  ) => Promise<ReviewVerdict>
  isActive?: (ctx: Context, request: ApprovalRequest) => boolean
}

export const AUTO_APPROVE_PERMISSION_PRESET = 'auto-approve'

interface PermissionPresetReader {
  current(events: readonly unknown[]): string
}

export function requestUsesAutoApprove(ctx: Context, request: ApprovalRequest): boolean {
  const permissionPresets = (ctx as Context & { permissionPresets: PermissionPresetReader }).permissionPresets
  return permissionPresets.current(request.agent.session.events) === AUTO_APPROVE_PERMISSION_PRESET
}

function failureCategory(error: unknown): string {
  if (error instanceof DOMException && error.name === 'TimeoutError') return 'timeout'
  if (error instanceof Error) {
    if (error.message.includes('JSON') || error.message.includes('reviewer output')) return 'invalid-output'
    if (error.message.includes('tool')) return 'tool-loop'
    if (error.name === 'AbortError') return 'aborted'
  }
  return 'model-unavailable'
}

function combinedSignal(signal: AbortSignal | undefined, timeoutMs: number): AbortSignal {
  const timeout = AbortSignal.timeout(timeoutMs)
  return signal === undefined ? timeout : AbortSignal.any([signal, timeout])
}

let messageSequence = 1

function messageId(): string {
  return `dsh-auto-approve-${Date.now()}-${messageSequence++}`
}

interface PartialBlock {
  type?: string
  text: string
  id?: string
  name?: string
  arguments: string
  complete?: ContentBlock
}

class ReviewBlockAssembler {
  private readonly values = new Map<number, PartialBlock>()
  private readonly order: number[] = []
  finish: FinishReason = { kind: 'stop' }
  replayState: unknown

  private value(index: number): PartialBlock {
    let value = this.values.get(index)
    if (value === undefined) {
      value = { text: '', arguments: '' }
      this.values.set(index, value)
      this.order.push(index)
    }
    return value
  }

  push(chunk: StreamChunk): void {
    if (chunk.type === 'finish') {
      this.finish = chunk.reason
      this.replayState = chunk.replayState
      return
    }
    if (chunk.type === 'usage') return
    const value = this.value(chunk.index)
    if (chunk.type === 'block-start') value.type = chunk.blockType
    else if (chunk.type === 'text-delta' || chunk.type === 'reasoning-delta') value.text += chunk.text
    else if (chunk.type === 'tool-call-delta') {
      value.type = 'tool-call'
      value.id = String(chunk.id)
      if (chunk.name !== undefined) value.name = chunk.name
      value.arguments += chunk.argumentsDelta
    } else if (chunk.type === 'block-end') value.complete = chunk.block
  }

  blocks(): ContentBlock[] {
    return this.order.map((index) => {
      const value = this.values.get(index)!
      if (value.complete !== undefined) return value.complete
      if (value.type === 'text') return { type: 'text', text: value.text }
      if (value.type === 'reasoning') return { type: 'reasoning', text: value.text }
      if (value.type === 'tool-call' && value.id !== undefined && value.name !== undefined) {
        return { type: 'tool-call', id: value.id as ToolCallBlock['id'], name: value.name, arguments: value.arguments }
      }
      throw new Error(`reviewer stream left block ${index} incomplete`)
    })
  }
}

function userMessage(content: ContentBlock[]): Message {
  return Object.freeze({ id: messageId() as Message['id'], role: 'user' as const, content, source: { kind: 'plugin' as const, plugin: 'dsh-auto-approve' } })
}

function assistantMessage(content: ContentBlock[], selected: ReviewerModel, replayState: unknown): Message {
  return Object.freeze({
    id: messageId() as Message['id'], role: 'assistant' as const, content,
    source: { kind: 'model' as const, provider: selected.provider, model: selected.model, ...(replayState === undefined ? {} : { replayState }) },
  })
}

function toolResultMessage(call: ToolCallBlock, content: ContentBlock[], isError: boolean): Message {
  return Object.freeze({
    id: messageId() as Message['id'], role: 'user' as const,
    content: [{ type: 'tool-result' as const, toolCallId: call.id, content, isError }],
    source: { kind: 'tool' as const, callId: call.id },
  })
}

export async function callReviewerModel(
  ctx: Context,
  selected: ReviewerModel,
  request: ApprovalRequest,
  config: AutoApproveConfig,
): Promise<ReviewVerdict> {
  const envelope = buildReviewEnvelope(request)
  const signal = combinedSignal(request.signal, config.modelTimeoutMs)
  const messages: Message[] = [userMessage([{ type: 'text', text: envelope.text }, ...envelope.images])]
  const tools = new ReviewerToolRuntime(
    ctx,
    request.agent.session.header.cwd ?? process.cwd(),
    request.agent.session.id,
  )
  try {
    for (let round = 0; ; round += 1) {
      if (signal.aborted) throw signal.reason
      const assembler = new ReviewBlockAssembler()
      for await (const chunk of ctx.llm.stream({
        provider: selected.provider,
        model: selected.model,
        ...(selected.reasoningEffort === undefined ? {} : { reasoningEffort: selected.reasoningEffort as never }),
        messages,
        system: REVIEWER_SYSTEM_PROMPT,
        tools: REVIEWER_TOOL_SCHEMAS,
        temperature: 0,
        maxTokens: 1_200,
        signal,
        sessionId: request.agent.session.id,
      })) assembler.push(chunk)

      const finish = assembler.finish
      if (finish.kind !== 'stop' && finish.kind !== 'tool-calls') {
        throw new Error(`reviewer stream finished with ${finish.kind}`)
      }
      const blocks = assembler.blocks()
      const toolCalls = blocks.filter((block): block is ToolCallBlock => block.type === 'tool-call')
      if (toolCalls.length === 0) {
        if (finish.kind !== 'stop') throw new Error('reviewer announced tool calls without a tool call block')
        const output = blocks.filter((block) => block.type === 'text').map((block) => block.text).join('')
        return parseReviewVerdict(output)
      }
      if (round >= config.maxToolRounds) throw new Error('reviewer tool-loop limit exceeded')
      messages.push(assistantMessage(blocks, selected, assembler.replayState))
      for (const call of toolCalls) {
        const result = await tools.execute(call)
        messages.push(toolResultMessage(call, result.content, result.isError))
      }
    }
  } finally {
    await tools.dispose()
  }
}

export class ApprovalReviewer {
  private readonly reviewModel: NonNullable<ReviewerDeps['reviewModel']>
  private readonly isActive: NonNullable<ReviewerDeps['isActive']>

  constructor(
    private readonly ctx: Context,
    private readonly config: () => AutoApproveConfig,
    private readonly audit: ReviewAuditLog,
    deps: ReviewerDeps = {},
  ) {
    this.reviewModel = deps.reviewModel ?? callReviewerModel
    this.isActive = deps.isActive ?? requestUsesAutoApprove
  }

  async review(request: ApprovalRequest): Promise<ReviewResult> {
    const current = this.config()
    const failures: ReviewFailureView[] = []
    for (const model of current.models) {
      if (request.signal?.aborted) throw request.signal.reason
      try {
        const verdict = await this.reviewModel(this.ctx, model, request, current)
        return { kind: 'decision', verdict, model }
      } catch (error) {
        if (request.signal?.aborted) throw request.signal.reason
        failures.push({ provider: model.provider, model: model.model, category: failureCategory(error) })
      }
    }
    return { kind: 'fallback', failures }
  }

  async handle(request: ApprovalRequest, next: () => Promise<ApprovalOutcome>): Promise<ApprovalOutcome> {
    if (!this.isActive(this.ctx, request)) return next()
    const current = this.config()
    if (request.signal?.aborted) return 'cancelled'
    if (!current.enabled) {
      this.audit.add({
        sessionId: String(request.agent.session.id), toolName: request.toolName,
        source: 'disabled', decision: 'manual', outcome: 'manual',
        reason: 'Auto approval is disabled; routed to human approval.', failures: [],
      })
      return next()
    }
    let result: ReviewResult
    try {
      result = await this.review(request)
    } catch {
      if (request.signal?.aborted) return 'cancelled'
      result = { kind: 'fallback', failures: [{ provider: 'reviewer', model: 'request-context', category: 'context-unavailable' }] }
    }
    if (result.kind === 'fallback') {
      const noReviewersConfigured = current.models.length === 0
      this.audit.add({
        sessionId: String(request.agent.session.id), toolName: request.toolName,
        source: 'reviewer-fallback', decision: 'manual', outcome: 'manual',
        fallbackKind: noReviewersConfigured ? 'no-reviewers-configured' : 'reviewers-unavailable',
        reason: noReviewersConfigured
          ? 'No reviewer models are configured; routed to human approval.'
          : 'Every configured reviewer failed; routed to human approval.',
        failures: result.failures,
      })
      return next()
    }
    const outcome: ApprovalOutcome | 'manual' = result.verdict.decision === 'allow'
      ? 'allowed-once'
      : result.verdict.decision === 'deny' ? 'rejected' : 'manual'
    this.audit.add({
      sessionId: String(request.agent.session.id), toolName: request.toolName,
      source: 'reviewer', decision: result.verdict.decision, outcome,
      provider: result.model.provider, model: result.model.model,
      reason: result.verdict.reason, failures: [],
    })
    if (outcome === 'manual') return next()
    return outcome
  }
}
