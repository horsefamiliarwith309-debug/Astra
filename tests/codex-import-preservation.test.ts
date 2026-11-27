import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mkdtemp, mkdir, readFile, readdir, realpath, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import type { Conversation } from '@shared/types'

const state = vi.hoisted(() => ({ userData: '' }))
vi.mock('electron', () => ({
  app: { getPath: (name: string) => name === 'userData' ? state.userData : '/tmp' },
}))

import { importCodexSnapshot, migrateCodexWorkspacePaths } from '../src/main/codex-import'
import { isCodexWorkspacePath } from '../src/main/codex-workspace'

describe('Codex import preservation', () => {
  let root = ''
  let codexHome = ''

  beforeEach(async () => {
    root = await mkdtemp(path.join(os.tmpdir(), 'astra-codex-preserve-'))
    state.userData = path.join(root, 'app')
    codexHome = path.join(root, 'codex')
    await mkdir(state.userData, { recursive: true })
    await mkdir(codexHome, { recursive: true })
    vi.stubEnv('CODEX_HOME', codexHome)
    const database = new DatabaseSync(path.join(codexHome, 'state_5.sqlite'))
    database.exec('create table threads (id text, title text, cwd text, model text, created_at integer, updated_at integer, rollout_path text, first_user_message text, preview text)')
    database.close()
  })

  afterEach(async () => {
    vi.unstubAllEnvs()
    await rm(root, { recursive: true, force: true })
  })

  it('keeps previously imported conversations when the source database has no active rows', async () => {
    const imported: Conversation = {
      id: 'codex:old-import',
      workspaceId: 'workspace',
      title: 'Previously imported',
      model: 'test',
      messages: [{ id: 'message', role: 'user', text: 'Keep me', createdAt: new Date().toISOString(), tools: [] }],
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      source: 'codex',
    }
    const data = {
      workspaces: [{ id: 'workspace', path: root, name: 'test' }],
      conversations: [imported],
      codexImport: null,
      restrictWorkspaces: false,
      deletedConversationIds: [],
    }
    await importCodexSnapshot(data, async () => {})
    expect(data.conversations.map((conversation) => conversation.id)).toEqual(['codex:old-import'])
  })

  it('runs imported conversations from a private copy without changing a shared source workspace', async () => {
    const source = path.join(root, 'project')
    const sessions = path.join(codexHome, 'sessions')
    await mkdir(source, { recursive: true })
    await mkdir(sessions, { recursive: true })
    await writeFile(path.join(source, 'README.md'), 'source version\n')
    const resolvedSource = await realpath(source)
    const createdAt = new Date().toISOString()
    const rolloutPath = path.join(sessions, 'rollout.jsonl')
    await writeFile(rolloutPath, [
      JSON.stringify({ type: 'session_meta', timestamp: createdAt, payload: { id: 'thread-1', cwd: source } }),
      JSON.stringify({ type: 'response_item', timestamp: createdAt, payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text: '继续修复项目' }] } }),
    ].join('\n'))
    const database = new DatabaseSync(path.join(codexHome, 'state_5.sqlite'))
    database.prepare('insert into threads (id, title, cwd, model, created_at, updated_at, rollout_path, first_user_message, preview) values (?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run('thread-1', '继续修复项目', source, 'test', Date.now(), Date.now(), rolloutPath, '继续修复项目', '继续修复项目')
    database.close()
    const now = new Date().toISOString()
    const native: Conversation = {
      id: 'astra:native', workspaceId: 'native', title: 'Native', model: 'test', messages: [],
      createdAt: now, updatedAt: now, source: 'astra',
    }
    const data = {
      workspaces: [{ id: 'native', path: source, name: 'project' }],
      conversations: [native],
      codexImport: null,
      restrictWorkspaces: false,
      deletedConversationIds: [] as string[],
    }

    const result = await importCodexSnapshot(data, async () => {})
    const imported = data.conversations.find((conversation) => conversation.id === 'codex:thread-1')!
    const importedWorkspace = data.workspaces.find((workspace) => workspace.id === imported.workspaceId)!
    expect(result.imported).toBe(1)
    expect(importedWorkspace.path).not.toBe(source)
    expect(isCodexWorkspacePath(importedWorkspace.path)).toBe(true)
    expect(importedWorkspace.codexSourcePath).toBe(resolvedSource)
    expect(data.workspaces.find((workspace) => workspace.id === 'native')?.path).toBe(source)
    expect(native.workspaceId).toBe('native')

    await writeFile(path.join(importedWorkspace.path, 'README.md'), 'Astra version\n')
    expect(await readFile(path.join(source, 'README.md'), 'utf8')).toBe('source version\n')
    await importCodexSnapshot(data, async () => {})
    expect(await readFile(path.join(importedWorkspace.path, 'README.md'), 'utf8')).toBe('Astra version\n')
    const index = JSON.parse(await readFile(path.join(state.userData, 'imports', 'codex', 'conversation-index.json'), 'utf8')) as Array<{ workspacePath: string; codexSourcePath: string }>
    expect(index[0].workspacePath).toBe(importedWorkspace.path)
    expect(index[0].codexSourcePath).toBe(resolvedSource)

    await rm(source, { recursive: true, force: true })
    expect(await readFile(path.join(importedWorkspace.path, 'README.md'), 'utf8')).toBe('Astra version\n')
    expect(await readdir(importedWorkspace.path)).toContain('README.md')
  })

  it('migrates old Codex conversations and resets runtimes that used the source cwd', async () => {
    const source = path.join(root, 'old-project')
    await mkdir(source, { recursive: true })
    await writeFile(path.join(source, 'file.txt'), 'old project\n')
    const resolvedSource = await realpath(source)
    const now = new Date().toISOString()
    const data = {
      workspaces: [{ id: 'old', path: source, name: 'old-project' }],
      conversations: [{
        id: 'codex:old', workspaceId: 'old', title: 'Old', model: 'test', messages: [],
        createdAt: now, updatedAt: now, source: 'codex' as const,
        runtimeId: 'old-runtime', contextSeeded: true,
      }],
      codexImport: null,
      restrictWorkspaces: false,
      deletedConversationIds: [] as string[],
    }

    expect(await migrateCodexWorkspacePaths(data)).toBe(true)
    expect(data.workspaces[0].path).not.toBe(source)
    expect(isCodexWorkspacePath(data.workspaces[0].path)).toBe(true)
    expect(data.workspaces[0].codexSourcePath).toBe(resolvedSource)
    expect(data.conversations[0].runtimeId).toBeUndefined()
    expect(data.conversations[0].contextSeeded).toBe(false)
    expect(await readFile(path.join(source, 'file.txt'), 'utf8')).toBe('old project\n')
    expect(await migrateCodexWorkspacePaths(data)).toBe(false)
  })
})
