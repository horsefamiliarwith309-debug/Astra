import type { Conversation } from '@shared/types'
import { AstraConversationReadError, readAstraConversationSnapshot, saveAstraConversationSnapshot } from './astra-conversations'
import { migrateCodexWorkspacePaths, readCodexConversationSnapshot, recoverCodexImportMetadata } from './codex-import'
import { findAstraJournal, isAstraJournalPath, readAstraJournal } from './journal'
import type { DesktopStore } from './store'

export class ConversationPersistence {
  private readonly hydratedAstra = new Set<string>()
  private readonly hydratedCodex = new Set<string>()
  private recoveredImport = false

  constructor(
    private readonly store: DesktopStore,
    private readonly isBusy: (conversationId: string) => boolean,
  ) {}

  async recoverImportedWorkspaces(): Promise<void> {
    if (this.recoveredImport) return
    this.recoveredImport = true
    const data = await this.store.load()
    const recovered = await recoverCodexImportMetadata(data)
    const migrated = await migrateCodexWorkspacePaths(data)
    if (recovered || migrated) await this.store.save()
  }

  resetImportRecovery(): void {
    this.recoveredImport = false
  }

  forget(id: string): void {
    this.hydratedAstra.delete(id)
    this.hydratedCodex.delete(id)
  }

  async hydrate(): Promise<void> {
    const data = await this.store.load()
    for (const conversation of [...data.conversations, ...data.subagents]) {
      if (this.isBusy(conversation.id)) continue
      try {
        await this.hydrateConversation(conversation)
      } catch (error) {
        if (!(error instanceof AstraConversationReadError)) throw error
        this.markUnreadable(conversation, error)
      }
    }
  }

  async save(conversation: Conversation): Promise<void> {
    if (conversation.recoveryError) throw new Error(conversation.recoveryError)
    const file = await saveAstraConversationSnapshot(conversation)
    if (conversation.source === 'codex') conversation.astraSnapshotPath = file
    else conversation.sourcePath = file
  }

  private async hydrateConversation(conversation: Conversation): Promise<void> {
    if (conversation.source === 'codex') {
      if (this.hydratedCodex.has(conversation.id)) return
      const astraSnapshot = conversation.astraSnapshotPath
        ? await readAstraConversationSnapshot(conversation.astraSnapshotPath)
        : null
      if (astraSnapshot) {
        conversation.messages = astraSnapshot.messages
        conversation.title = conversation.titleOverride || astraSnapshot.title
        conversation.model = astraSnapshot.model
        conversation.createdAt = astraSnapshot.createdAt
        conversation.updatedAt = astraSnapshot.updatedAt
        this.hydratedCodex.add(conversation.id)
        this.clearRecovery(conversation)
        return
      }
      if (!conversation.sourcePath) return
      const snapshot = await readCodexConversationSnapshot(conversation.sourcePath)
      if (!snapshot) return
      conversation.messages = snapshot.messages
      conversation.title = conversation.titleOverride || snapshot.title
      conversation.model = snapshot.model
      conversation.createdAt = snapshot.createdAt
      conversation.updatedAt = snapshot.updatedAt
      this.hydratedCodex.add(conversation.id)
      this.clearRecovery(conversation)
      return
    }
    if (this.hydratedAstra.has(conversation.id)) return
    let snapshotPath = conversation.sourcePath || ''
    let snapshot = snapshotPath ? await readAstraConversationSnapshot(snapshotPath) : null
    if (!snapshot) {
      const journalPath = conversation.sourcePath && isAstraJournalPath(conversation.sourcePath)
        ? conversation.sourcePath
        : await findAstraJournal(conversation.id)
      const journal = journalPath ? await readAstraJournal(journalPath) : null
      snapshot = journal
        ? {
            version: 1 as const,
            source: 'astra' as const,
            id: journal.id,
            title: journal.title,
            model: journal.model,
            createdAt: journal.createdAt,
            updatedAt: journal.updatedAt,
            messages: journal.messages,
          }
        : {
            version: 1 as const,
            source: 'astra' as const,
            id: conversation.id,
            title: conversation.title,
            model: conversation.model,
            createdAt: conversation.createdAt,
            updatedAt: conversation.updatedAt,
            messages: conversation.messages,
          }
      snapshotPath = await saveAstraConversationSnapshot({ ...conversation, ...snapshot })
    }
    if (!snapshot || snapshot.messages.length < conversation.messages.length) return
    conversation.sourcePath = snapshotPath
    conversation.messages = snapshot.messages
    conversation.model = snapshot.model
    conversation.createdAt = snapshot.createdAt
    conversation.updatedAt = snapshot.updatedAt
    if (!conversation.title || conversation.title === 'New conversation') conversation.title = snapshot.title
    if (conversation.titleOverride) conversation.title = conversation.titleOverride
    this.hydratedAstra.add(conversation.id)
    this.clearRecovery(conversation)
  }

  private markUnreadable(conversation: Conversation, error: unknown): void {
    const detail = error instanceof Error ? error.message : String(error)
    if (!conversation.recoveryError) conversation.recoveryResumeUnavailable = conversation.resumeUnavailable === true
    conversation.recoveryError = `${detail} 已停止保存这个会话，避免覆盖原文件。`
    conversation.resumeUnavailable = true
    conversation.messages = conversation.messages.filter((message) => message.id !== `snapshot-recovery:${conversation.id}`)
    conversation.messages.push({
      id: `snapshot-recovery:${conversation.id}`,
      role: 'system',
      text: `${conversation.recoveryError} 修复快照后可重新打开应用恢复；其他会话不受影响。`,
      createdAt: new Date().toISOString(),
      status: 'failed',
      tools: [],
    })
  }

  private clearRecovery(conversation: Conversation): void {
    if (!conversation.recoveryError) return
    conversation.resumeUnavailable = conversation.recoveryResumeUnavailable === true
    delete conversation.recoveryError
    delete conversation.recoveryResumeUnavailable
  }
}
