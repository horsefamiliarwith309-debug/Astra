import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

const state = vi.hoisted(() => ({ userData: '' }))
vi.mock('electron', () => ({
  app: {
    getPath: (name: string) => name === 'userData' ? state.userData : '/tmp',
  },
}))

import { DesktopStore } from '../src/main/store'

describe('DesktopStore conversation metadata', () => {
  let root = ''

  beforeEach(async () => {
    root = await mkdtemp(path.join(os.tmpdir(), 'astra-store-test-'))
    state.userData = root
  })

  afterEach(async () => {
    await rm(root, { recursive: true, force: true })
  })

  it('defaults missing deletion tombstones to an empty list', async () => {
    await writeFile(path.join(root, 'workspace.json'), JSON.stringify({
      workspaces: [{ id: 'workspace', path: root, name: 'test' }],
      conversations: [],
      codexImport: null,
      settings: { model: 'test', permissionMode: 'prompt', activeWorkspaceId: 'workspace', activeConversationId: null },
      restrictWorkspaces: false,
    }))
    const store = new DesktopStore()
    expect((await store.load()).deletedConversationIds).toEqual([])
  })

  it('preserves queued messages and migrates legacy permission modes', async () => {
    await writeFile(path.join(root, 'workspace.json'), JSON.stringify({
      workspaces: [{ id: 'workspace', path: root, name: 'test' }],
      conversations: [{
        id: 'conversation', workspaceId: 'workspace', title: 'test', model: 'test',
        messages: [
          { id: 'queued', role: 'user', text: 'Follow up', createdAt: new Date().toISOString(), status: 'queued', tools: [] },
          { id: 'assistant', role: 'assistant', text: '', createdAt: new Date().toISOString(), status: 'streaming', tools: [] },
        ],
        createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), source: 'astra',
      }],
      codexImport: null,
      settings: { model: 'test', permissionMode: 'accept_edits', activeWorkspaceId: 'workspace', activeConversationId: 'conversation' },
      restrictWorkspaces: false,
    }))
    const store = new DesktopStore()
    const data = await store.load()
    expect(data.settings.permissionMode).toBe('auto')
    expect(data.conversations[0].messages[0].status).toBe('queued')
    expect(data.conversations[0].messages[1].status).toBe('interrupted')
  })

  it('persists subagent metadata while keeping transcripts external', async () => {
    const store = new DesktopStore()
    const data = await store.load()
    data.subagents = [{
      id: 'subagent', workspaceId: data.workspaces[0].id, title: 'Research', model: 'test',
      messages: [{ id: 'message', role: 'assistant', text: ' Findings ', createdAt: new Date().toISOString(), status: 'completed', tools: [] }],
      createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), source: 'astra', sideTask: true, parentId: 'parent',
      subagent: { name: 'Research', description: 'Research task', status: 'completed', stepId: 'step' },
    }]
    await store.save()
    const persisted = JSON.parse(await readFile(path.join(root, 'workspace.json'), 'utf8'))
    expect(persisted.subagents[0].subagent.status).toBe('completed')
    expect(persisted.subagents[0].messages).toEqual([])
  })

  it('persists tombstones while keeping message snapshots external', async () => {
    const store = new DesktopStore()
    const data = await store.load()
    data.deletedConversationIds = ['codex:deleted']
    data.conversations = [{
      id: 'native', workspaceId: data.workspaces[0].id, title: 'test', model: 'test',
      messages: [{ id: 'message', role: 'user', text: 'secret', createdAt: new Date().toISOString(), tools: [] }],
      createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), source: 'astra', pinnedGlobal: true,
    }]
    await store.save()
    const persisted = JSON.parse(await readFile(path.join(root, 'workspace.json'), 'utf8'))
    expect(persisted.deletedConversationIds).toEqual(['codex:deleted'])
    expect(persisted.conversations[0].pinnedGlobal).toBe(true)
    expect(persisted.conversations[0].messages).toEqual([])
  })
})
