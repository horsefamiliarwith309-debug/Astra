import { app } from 'electron'
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import path from 'node:path'
import type { ChatMessage, Conversation } from '@shared/types'

interface AstraConversationSnapshot {
  version: 1
  source: 'astra'
  id: string
  title: string
  model: string
  createdAt: string
  updatedAt: string
  messages: ChatMessage[]
}

export class AstraConversationReadError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options)
    this.name = 'AstraConversationReadError'
  }
}

export function astraConversationRoot(): string {
  return path.join(app.getPath('userData'), 'conversations', 'astra')
}

export function astraConversationPath(id: string): string {
  const safeId = path.basename(id).replace(/[^A-Za-z0-9._-]/g, '_')
  return path.join(astraConversationRoot(), `${safeId}.json`)
}

export function isAstraConversationPath(filePath: string): boolean {
  const relative = path.relative(astraConversationRoot(), filePath)
  return Boolean(relative) && !relative.startsWith(`..${path.sep}`) && relative !== '..' && !path.isAbsolute(relative)
}

export async function saveAstraConversationSnapshot(conversation: Conversation): Promise<string> {
  const file = astraConversationPath(conversation.id)
  const snapshot: AstraConversationSnapshot = {
    version: 1,
    source: 'astra',
    id: conversation.id,
    title: conversation.title,
    model: conversation.model,
    createdAt: conversation.createdAt,
    updatedAt: conversation.updatedAt,
    messages: conversation.messages,
  }
  await mkdir(path.dirname(file), { recursive: true })
  const temporary = `${file}.${crypto.randomUUID()}.tmp`
  await writeFile(temporary, `${JSON.stringify(snapshot, null, 2)}\n`, 'utf8')
  await rename(temporary, file)
  return file
}

export async function readAstraConversationSnapshot(filePath: string): Promise<AstraConversationSnapshot | null> {
  if (!isAstraConversationPath(filePath)) return null
  let serialized: string
  try {
    serialized = await readFile(filePath, 'utf8')
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
    throw new AstraConversationReadError(`无法读取会话快照 ${filePath}。原文件已保留，请检查磁盘和文件权限。`, { cause: error })
  }
  let snapshot: AstraConversationSnapshot
  try {
    snapshot = JSON.parse(serialized) as AstraConversationSnapshot
  } catch (error) {
    throw new AstraConversationReadError(`会话快照 ${filePath} 已损坏。原文件已保留，请从备份恢复。`, { cause: error })
  }
  if (snapshot.version !== 1 || snapshot.source !== 'astra' || !Array.isArray(snapshot.messages)) {
    throw new AstraConversationReadError(`会话快照 ${filePath} 格式无效。原文件已保留，请从备份恢复。`)
  }
  return snapshot
}
