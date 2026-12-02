import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Conversation } from '../src/shared/types'

const state = vi.hoisted(() => ({ userData: '', home: '' }))
vi.mock('electron', () => ({
  app: { getPath: (name: string) => name === 'userData' ? state.userData : name === 'home' ? state.home : '/tmp' },
}))

import { saveAstraConversationSnapshot } from '../src/main/astra-conversations'
import { ConversationPersistence } from '../src/main/conversation-persistence'
import { DesktopStore } from '../src/main/store'

function conversation(id: string, text: string): Conversation {
  return {
    id,
    workspaceId: 'workspace',
    title: id,
    model: 'test',
    source: 'astra',
    messages: [{ id: `${id}-message`, role: 'user', text, createdAt: '2026-12-02T00:00:00.000Z', status: 'completed', tools: [] }],
    createdAt: '2026-12-02T00:00:00.000Z',
    updatedAt: '2026-12-02T00:00:00.000Z',
  }
}

describe('ConversationPersistence recovery', () => {
  let root = ''

  beforeEach(async () => {
    root = await mkdtemp(path.join(os.tmpdir(), 'astra-conversation-recovery-'))
    state.userData = root
    state.home = path.join(root, 'home')
  })

  afterEach(async () => {
    await rm(root, { recursive: true, force: true })
  })

  it('preserves a damaged snapshot, keeps other conversations available and recovers after repair', async () => {
    const damaged = conversation('damaged', 'original damaged history')
    const healthy = conversation('healthy', 'healthy history')
    const damagedPath = await saveAstraConversationSnapshot(damaged)
    damaged.sourcePath = damagedPath
    healthy.sourcePath = await saveAstraConversationSnapshot(healthy)
    const seed = new DesktopStore()
    const data = await seed.load()
    data.workspaces = [{ id: 'workspace', name: 'workspace', path: root, available: true }]
    data.conversations = [damaged, healthy]
    data.restrictWorkspaces = false
    data.settings.activeWorkspaceId = 'workspace'
    data.settings.activeConversationId = 'damaged'
    await seed.save()
    await writeFile(damagedPath, '{"version":')

    const store = new DesktopStore()
    const persistence = new ConversationPersistence(store, () => false)
    const loaded = await store.load()
    await persistence.hydrate()
    const recoveredDamaged = loaded.conversations.find((item) => item.id === 'damaged')!
    const loadedHealthy = loaded.conversations.find((item) => item.id === 'healthy')!

    expect(loadedHealthy.messages[0].text).toBe('healthy history')
    expect(recoveredDamaged.recoveryError).toMatch(/原文件已保留/)
    expect(recoveredDamaged.resumeUnavailable).toBe(true)
    expect(recoveredDamaged.messages[0].text).toMatch(/其他会话不受影响/)
    await expect(persistence.save(recoveredDamaged)).rejects.toThrow(/避免覆盖原文件/)
    expect(await readFile(damagedPath, 'utf8')).toBe('{"version":')

    await saveAstraConversationSnapshot(damaged)
    await persistence.hydrate()
    expect(recoveredDamaged.messages[0].text).toBe('original damaged history')
    expect(recoveredDamaged.recoveryError).toBeUndefined()
    expect(recoveredDamaged.resumeUnavailable).toBe(false)
  })
})
