import type { ChatMessage, Conversation, RunStep, SubagentStatus, ToolCall } from '@shared/types'

export type AstraRunSummary = {
  runId: string
  parentRunId?: string
  depth: number
  name?: string
  status: string
}

export type AstraSessionInspection = {
  runs: AstraRunSummary[]
  messages: ChatMessage[]
  messagesByRunId: Map<string, ChatMessage[]>
}

type JsonRecord = Record<string, unknown>

function record(value: unknown): JsonRecord {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as JsonRecord : {}
}

function textValue(value: unknown): string {
  if (typeof value === 'string') return value
  if (Array.isArray(value)) return value.map(textValue).filter(Boolean).join('\n')
  const item = record(value)
  if (typeof item.text === 'string') return item.text
  if (item.content !== undefined) return textValue(item.content)
  return ''
}

function toolCalls(value: unknown): ToolCall[] {
  if (!Array.isArray(value)) return []
  return value.flatMap((entry, index) => {
    const item = record(entry)
    const name = typeof item.name === 'string' ? item.name : typeof item.tool === 'string' ? item.tool : '工具调用'
    const description = textValue(item.description ?? item.arguments ?? item.input)
    return [{
      id: typeof item.id === 'string' ? item.id : `tool-${index}`,
      name,
      description,
      status: 'completed' as const,
    }]
  })
}

function transcriptMessages(items: unknown[], runId?: string): ChatMessage[] {
  return items.flatMap((entry, index) => {
    const item = record(entry)
    if (runId && item.run_id !== runId) return []
    const role = item.role === 'user' || item.role === 'assistant' ? item.role : null
    if (!role) return []
    const content = textValue(item.content)
    const tools = toolCalls(item.tool_calls)
    if (!content && tools.length === 0) return []
    const reasoning = textValue(item.reasoning)
    const steps = reasoning ? [{
      id: `reasoning-${index}`,
      kind: 'thinking' as const,
      title: '思考',
      detail: reasoning,
      status: 'completed' as const,
      startedAt: typeof item.created_at === 'string' ? item.created_at : new Date(0).toISOString(),
    }] : undefined
    return [{
      id: typeof item.source_event_id === 'string'
        ? item.source_event_id
        : `${typeof item.session_id === 'string' ? item.session_id : 'session'}:${typeof item.item_seq === 'number' ? item.item_seq : index}`,
      role,
      text: content,
      createdAt: typeof item.created_at === 'string' ? item.created_at : new Date(0).toISOString(),
      status: 'completed' as const,
      tools,
      steps,
    }]
  })
}

export function parseAstraSessionInspection(value: unknown): AstraSessionInspection {
  const root = record(value)
  const runTree = record(root.run_tree)
  const runs = (Array.isArray(runTree.runs) ? runTree.runs : [])
    .flatMap((entry) => {
      const item = record(entry)
      if (typeof item.run_id !== 'string') return []
      return [{
        runId: item.run_id,
        parentRunId: typeof item.parent_run_id === 'string' ? item.parent_run_id : undefined,
        depth: typeof item.depth === 'number' ? item.depth : 0,
        name: typeof item.agent_name === 'string' ? item.agent_name : undefined,
        status: typeof item.status === 'string' ? item.status : 'running',
      }]
    })
  const transcript = record(root.transcript)
  const items = Array.isArray(transcript.items) ? transcript.items : []
  const messages = transcriptMessages(items)
  const messagesByRunId = new Map<string, ChatMessage[]>()
  for (const item of items) {
    const entry = record(item)
    if (typeof entry.run_id !== 'string') continue
    const list = messagesByRunId.get(entry.run_id) || []
    list.push(...transcriptMessages([item]))
    messagesByRunId.set(entry.run_id, list)
  }
  return { runs, messages, messagesByRunId }
}

export function subagentStatus(value: string): SubagentStatus {
  const status = value.toLowerCase()
  if (['completed', 'complete', 'succeeded', 'success', 'finished'].includes(status)) return 'completed'
  if (['failed', 'error', 'errored'].includes(status)) return 'failed'
  if (['cancelled', 'canceled', 'stopped', 'interrupted'].includes(status)) return 'stopped'
  return 'running'
}

export function isSubagentControlAction(description: string): boolean {
  return /^Agent:\s*(wait|get_result|list|send_message|run_chain)\b/i.test(description)
}

export function messagesForRun(inspection: AstraSessionInspection, runId: string): ChatMessage[] {
  return inspection.messagesByRunId.get(runId) || []
}

export function applySubagentInspection(
  subagent: Conversation,
  run: AstraRunSummary,
  messages: ChatMessage[],
  observedAt: string,
): boolean {
  if (!subagent.subagent) return false
  let changed = false
  const name = run.name?.trim()
  if (name && subagent.subagent.name !== name) {
    subagent.subagent.name = name
    subagent.title = name
    changed = true
  }
  const status = subagentStatus(run.status)
  if (subagent.subagent.status !== status) {
    subagent.subagent.status = status
    changed = true
  }
  if (subagent.subagent.runId !== run.runId || subagent.subagent.parentRunId !== run.parentRunId) {
    subagent.subagent.runId = run.runId
    subagent.subagent.parentRunId = run.parentRunId
    changed = true
  }
  if (messages.length > 0 && JSON.stringify(subagent.messages) !== JSON.stringify(messages)) {
    subagent.messages = messages
    changed = true
  }
  const result = [...messages].reverse().find((message) => message.role === 'assistant' && message.text)?.text
  if (result && subagent.subagent.result !== result) {
    subagent.subagent.result = result
    changed = true
  }
  if (status === 'failed' && !subagent.subagent.error) {
    subagent.subagent.error = '子智能体执行失败。'
    changed = true
  }
  if (status === 'completed' || status === 'failed' || status === 'stopped') {
    if (status !== 'failed' && subagent.subagent.error) {
      subagent.subagent.error = undefined
      changed = true
    }
  }
  if (changed) subagent.updatedAt = observedAt
  return changed
}

export function linkSubagentStep(steps: RunStep[] | undefined, stepId: string, subagentConversationId: string): void {
  const step = steps?.find((item) => item.id === stepId)
  if (step) step.subagentConversationId = subagentConversationId
}

export function applySubagentStatusToParentStep(parent: Conversation, subagent: Conversation, observedAt: string): boolean {
  if (!subagent.subagent) return false
  const step = parent.messages.flatMap((message) => message.steps || []).find((item) => item.id === subagent.subagent?.stepId)
  if (!step) return false
  const status = subagent.subagent.status === 'completed'
    ? 'completed'
    : subagent.subagent.status === 'running'
      ? 'running'
      : 'failed'
  if (step.status === status) return false
  step.status = status
  if (status === 'running') {
    delete step.completedAt
    delete step.durationMs
  } else {
    step.completedAt = observedAt
    step.durationMs = Math.max(0, new Date(observedAt).getTime() - new Date(step.startedAt).getTime())
  }
  return true
}
