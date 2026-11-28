import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

const state = vi.hoisted(() => ({ userData: '', home: '' }))
vi.mock('electron', () => ({
  app: {
    getPath: (name: string) => name === 'userData' ? state.userData : name === 'home' ? state.home : '/tmp',
  },
}))

import { DesktopStore } from '../src/main/store'

describe('DesktopStore conversation metadata', () => {
  let root = ''

  beforeEach(async () => {
    root = await mkdtemp(path.join(os.tmpdir(), 'astra-store-test-'))
    state.userData = root
    state.home = path.join(root, 'home')
    await mkdir(state.home, { recursive: true })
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
    expect((await store.load()).fileAccessGuideCompleted).toBe(true)
    expect((await store.load()).settings.themePreset).toBe('terracotta')
    expect((await store.load()).settings.themeMode).toBe('light')
    expect((await store.load()).settings.notificationsEnabled).toBe(true)
    expect((await store.load()).settings.notificationDoNotDisturb).toBe(false)
  })

  it('persists appearance preferences across restarts', async () => {
    const store = new DesktopStore()
    const data = await store.load()
    data.settings.themePreset = 'ocean'
    data.settings.themeMode = 'dark'
    await store.save()

    const reloaded = new DesktopStore()
    expect((await reloaded.load()).settings.themePreset).toBe('ocean')
    expect((await reloaded.load()).settings.themeMode).toBe('dark')
  })

  it('persists notification preferences across restarts', async () => {
    const store = new DesktopStore()
    const data = await store.load()
    data.settings.notificationsEnabled = false
    data.settings.notificationDoNotDisturb = true
    await store.save()

    const reloaded = new DesktopStore()
    expect((await reloaded.load()).settings.notificationsEnabled).toBe(false)
    expect((await reloaded.load()).settings.notificationDoNotDisturb).toBe(true)
  })

  it('starts fresh installs outside Documents and shows the file access guide', async () => {
    await mkdir(path.join(state.home, 'Documents', 'ChatGPT', 'A to A'), { recursive: true })
    const store = new DesktopStore()
    const data = await store.load()
    expect(data.workspaces[0].path).toBe(state.home)
    expect(data.fileAccessGuideCompleted).toBe(false)
    await store.save()
    const persisted = JSON.parse(await readFile(path.join(root, 'workspace.json'), 'utf8'))
    expect(persisted.fileAccessGuideCompleted).toBe(false)
  })

  it('keeps a completed file access authorization dismissed across restarts', async () => {
    const store = new DesktopStore()
    const data = await store.load()
    data.fileAccessGuideCompleted = true
    await store.save()

    const reloaded = new DesktopStore()
    expect((await reloaded.load()).fileAccessGuideCompleted).toBe(true)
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
        checkpoints: [{
          id: 'checkpoint', conversationId: 'conversation', messageId: 'assistant', kind: 'turn_started',
          label: '开始', status: 'running', createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), messageCount: 2,
        }],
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
    expect(data.conversations[0].checkpoints?.[0].status).toBe('interrupted')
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
