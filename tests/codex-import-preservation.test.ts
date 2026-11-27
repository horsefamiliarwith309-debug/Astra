import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mkdtemp, mkdir, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import type { Conversation } from '@shared/types'

const state = vi.hoisted(() => ({ userData: '' }))
vi.mock('electron', () => ({
  app: { getPath: (name: string) => name === 'userData' ? state.userData : '/tmp' },
}))

import { importCodexSnapshot } from '../src/main/codex-import'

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
})
