import { describe, expect, it } from 'vitest'
import type { ChatMessage, Conversation } from '@shared/types'
import {
  branchHistory,
  branchTitle,
  conversationExportFileName,
  conversationToJson,
  conversationToMarkdown,
  planConversationBranch,
} from '../src/main/conversation-actions'

function message(id: string, role: 'user' | 'assistant' | 'system', text: string, createdAt: string): ChatMessage {
  return { id, role, text, createdAt, status: 'completed', tools: [] }
}

function conversation(messages: ChatMessage[]): Conversation {
  return {
    id: 'conversation',
    workspaceId: 'workspace',
    title: 'Payment bug',
    model: 'test-model',
    messages,
    createdAt: '2026-11-26T10:00:00.000Z',
    updatedAt: '2026-11-27T10:00:00.000Z',
    source: 'astra',
  }
}

describe('conversation branches', () => {
  const messages = [
    message('1', 'user', 'Find the payment bug', '10:00'),
    message('2', 'assistant', 'The retry loop is wrong', '10:01'),
    message('3', 'user', 'Fix it safely', '10:02'),
    message('4', 'assistant', 'Use an idempotency key', '10:03'),
  ]

  it('keeps history through an arbitrary answer', () => {
    const parent = conversation(messages)
    const history = branchHistory(parent, '2')
    expect(history.map((item) => item.id)).toEqual(['1', '2'])
    expect(history).not.toBe(parent.messages)
  })

  it('resends an edited user message into a branch without altering the old turn', () => {
    const parent = conversation(messages)
    const plan = planConversationBranch(parent, '3', 'resend', 'Fix it with tests')
    expect(plan.titlePrefix).toBe('编辑重发')
    expect(plan.messages.map((item) => item.id)).toEqual(['1', '2'])
    expect(plan.prompt).toBe('Fix it with tests')
    expect(parent.messages[2].text).toBe('Fix it safely')
  })

  it('regenerates from the original user message and excludes the previous answer', () => {
    const parent = conversation(messages)
    const plan = planConversationBranch(parent, '4', 'regenerate')
    expect(plan.titlePrefix).toBe('重新生成')
    expect(plan.messages.map((item) => item.id)).toEqual(['1', '2', '3'])
    expect(plan.prompt).toBe('Fix it safely')
  })

  it('rejects invalid branch points', () => {
    const parent = conversation([message('user', 'user', 'Hello', '10:00')])
    expect(() => planConversationBranch(parent, 'user', 'regenerate')).toThrow('assistant answer')
    expect(() => planConversationBranch(parent, 'user', 'resend', '')).toThrow('cannot be empty')
  })

  it('creates a bounded branch title', () => {
    expect(branchTitle('A very long existing conversation title that must not be fully copied', {
      action: 'branch',
      messages: [],
      titlePrefix: '分支',
    })).toMatch(/^分支 · .{1,30}…$/)
  })
})

describe('conversation export', () => {
  it('serializes roles, tools, usage, and attachments to Markdown', () => {
    const source = conversation([
      {
        ...message('1', 'user', '```gas\nReview this\n```', '10:00'),
        attachments: [{ id: 'file', name: 'report.pdf', mimeType: 'application/pdf', size: 10, path: '/tmp/report.pdf', kind: 'document' }],
      },
      {
        ...message('2', 'assistant', 'Done', '10:01'),
        tools: [{ id: 'tool', name: 'bash', description: 'pwd', status: 'completed', durationMs: 10 }],
        usage: { input: 10, output: 2 },
      },
    ])
    const markdown = conversationToMarkdown(source)
    expect(markdown).toContain('# Payment bug')
    expect(markdown).toContain('````gas')
    expect(markdown).toContain('附件：report.pdf')
    expect(markdown).toContain('工具：bash（completed）')
    expect(markdown).toContain('Token：输入 10，输出 2')
  })

  it('exports a versioned JSON document and a safe file name', () => {
    const source = conversation([message('1', 'assistant', 'Done', '10:00')])
    const parsed = JSON.parse(conversationToJson(source, new Date('2026-11-27T00:00:00.000Z')))
    expect(parsed.version).toBe(1)
    expect(parsed.exportedAt).toBe('2026-11-27T00:00:00.000Z')
    expect(parsed.conversation.id).toBe('conversation')
    expect(conversationExportFileName(source, 'markdown', new Date('2026-11-27T00:00:00.000Z')))
      .toBe('Payment-bug-2026-11-27.markdown')
  })
})
