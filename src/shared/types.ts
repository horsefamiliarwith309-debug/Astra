import type { FileAttachmentKind } from '@shared/files'

export const PERMISSION_MODES = ['prompt', 'accept_edits', 'plan', 'deny', 'auto', 'bypass'] as const
export type PermissionMode = (typeof PERMISSION_MODES)[number]
export const VISIBLE_PERMISSION_MODES = ['prompt', 'auto', 'bypass'] as const
export const WORKSPACE_COLORS = ['terracotta', 'blue', 'green', 'gold', 'purple', 'cyan', 'pink', 'slate'] as const
export type WorkspaceColor = (typeof WORKSPACE_COLORS)[number]
export const WORKSPACE_SHAPES = ['rounded', 'circle', 'square', 'diamond'] as const
export type WorkspaceShape = (typeof WORKSPACE_SHAPES)[number]
export const WORKSPACE_EMOJIS = ['📁', '🚀', '🎮', '📚', '🧪', '🤖', '💼', '🎨', '🛠️', '🌱', '🔬', '💡'] as const

export interface ModelInfo {
  name: string
  description: string
  contextWindow: number
  active: boolean
}

export interface AuthInfo {
  signedIn: boolean
  summary: string
}

export interface Workspace {
  id: string
  path: string
  name: string
  available?: boolean
  managed?: boolean
  codexSourcePath?: string
  nameCustomized?: boolean
  pinned?: boolean
  emoji?: string
  color?: WorkspaceColor
  shape?: WorkspaceShape
}

export type WorkspaceMetadataPatch = {
  name?: string
  pinned?: boolean
  emoji?: string | null
  color?: WorkspaceColor
  shape?: WorkspaceShape
}

export type MessageRole = 'user' | 'assistant' | 'system'
export type ToolStatus = 'running' | 'completed' | 'failed'
export type RunStepKind = 'thinking' | 'read' | 'search' | 'command' | 'edit' | 'web' | 'tool' | 'message' | 'subagent'
export type SubagentStatus = 'running' | 'completed' | 'failed' | 'stopped'

export interface RunStep {
  id: string
  kind: RunStepKind
  title: string
  detail?: string
  status: ToolStatus
  startedAt: string
  completedAt?: string
  durationMs?: number
  toolName?: string
  subagentConversationId?: string
}

export interface ToolCall {
  id: string
  name: string
  description: string
  status: ToolStatus
  durationMs?: number
}

export type ChatMessage = {
  id: string
  role: MessageRole
  text: string
  createdAt: string
  status?: 'streaming' | 'queued' | 'completed' | 'failed' | 'interrupted'
  tools: ToolCall[]
  steps?: RunStep[]
  usage?: TokenUsage
  model?: string
  attachments?: FileAttachment[]
}

export type TokenUsage = {
  input: number
  output: number
}

// --------------------------- Chat attachments ------------

/** A renderer-side file waiting to be persisted by the main process. */
export type FileAttachmentInput = {
  name: string
  mimeType: string
  size: number
  dataUrl: string
}

/** An app-owned file attachment displayed in a persisted chat message. */
export type FileAttachment = {
  id: string
  name: string
  mimeType: string
  size: number
  path: string
  kind: FileAttachmentKind
  url?: string
  extractedText?: string
  imageLabels?: string[]
  pageCount?: number
}

// --------------------------- Embedded browser ------------

/** Current navigation state for the isolated Electron browser panel. */
export type BrowserSnapshot = {
  url: string
  title: string
  loading: boolean
  canGoBack: boolean
  canGoForward: boolean
  error: string
}

/** Browser viewport bounds relative to the desktop window content area. */
export type BrowserBounds = {
  x: number
  y: number
  width: number
  height: number
}

export type ConversationSource = 'astra' | 'codex'

export type SubagentMetadata = {
  name: string
  description: string
  status: SubagentStatus
  stepId: string
  runId?: string
  parentRunId?: string
  result?: string
  error?: string
}

export type DocumentPreview = {
  name: string
  path: string
  content: string
  kind: 'markdown' | 'text'
  truncated: boolean
}

export type DocumentOpenTarget = 'default' | 'preview' | 'choose'

export interface Conversation {
  id: string
  workspaceId: string
  title: string
  titleOverride?: string
  model: string
  messages: ChatMessage[]
  createdAt: string
  updatedAt: string
  source?: ConversationSource
  sourcePath?: string
  astraSnapshotPath?: string
  runtimeId?: string
  contextSeeded?: boolean
  resumeUnavailable?: boolean
  pinnedGlobal?: boolean
  pinnedWorkspace?: boolean
  groupName?: string
  unread?: boolean
  archivedAt?: string
  sideTask?: boolean
  parentId?: string
  subagent?: SubagentMetadata
}

export type ConversationMetadataPatch = {
  title?: string
  pinnedGlobal?: boolean
  pinnedWorkspace?: boolean
  groupName?: string | null
  unread?: boolean
  archivedAt?: string | null
}

export type McpScope = 'user' | 'project'

export interface McpToolInfo {
  name: string
  description: string
}

export interface McpServerInfo {
  name: string
  scope: McpScope
  transport: 'stdio' | 'http' | 'sse' | 'ws'
  enabled: boolean
  credentialsConfigured: boolean
  editableConfig: string
}

export interface McpServerInput {
  name: string
  scope: McpScope
  config: string
  enabled: boolean
}

export interface ExternalCapabilities {
  shell: boolean
  fileEditing: boolean
  browserControl: boolean
  guiAutomation: boolean
  wechatCli: boolean
  wechatMcp: boolean
  mcpServers: McpServerInfo[]
}

export interface McpTestResult {
  ok: boolean
  detail: string
  tools: McpToolInfo[]
  checkedAt: string
}

export interface SkillInfo {
  id: string
  name: string
  version: string
  source: string
  status: string
  description: string
}

export type CapabilityEventStatus = 'success' | 'failed' | 'running'

export interface CapabilityOperationEvent {
  id: string
  source: string
  action: string
  status: CapabilityEventStatus
  detail: string
  createdAt: string
}

export interface CapabilityAuditEvent {
  id: string
  summary: string
  createdAt: string
}

export interface CapabilityCallLog {
  id: string
  source: string
  tool: string
  conversationId: string
  conversationTitle: string
  status: ToolStatus
  startedAt: string
  completedAt?: string
  durationMs?: number
  failureReason?: string
}

export interface CapabilityCenterSnapshot {
  loadedAt: string
  mcpServers: McpServerInfo[]
  skills: SkillInfo[]
  callLogs: CapabilityCallLog[]
  operationLogs: CapabilityOperationEvent[]
  permissionAudit: CapabilityAuditEvent[]
  mcpError?: string
  skillError?: string
  auditError?: string
}

export interface CodexDetection {
  available: boolean
  conversations: number
  allowedConversations: number
  fullConversations: number
  metadataOnlyConversations: number
  workspaces: number
  allowedWorkspaces: number
  automations: number
  memories: number
  skills: number
  mcpServers: number
  plugins: number
  unavailableWorkspaces: number
}

export interface CodexImportSummary {
  importedAt: string
  conversations: number
  fullConversations: number
  metadataOnlyConversations: number
  workspaces: number
  automations: number
  memories: number
  skills: number
  mcpServers: number
  plugins: number
  unavailableWorkspaces: number
}

export interface CodexImportResult extends CodexImportSummary {
  imported: number
  updated: number
  unchanged: number
  failed: number
}

export interface Approval {
  id: string
  conversationId: string
  threadId: string
  turnId: string
  tool: string
  header: string
  detail?: string
  reason: string
  args: unknown
}

export interface AstraEvent {
  conversationId: string
  method: string
  params: Record<string, unknown>
}

export interface DesktopSnapshot {
  auth: AuthInfo
  astraVersion: string
  astraPath: string
  models: ModelInfo[]
  workspaces: Workspace[]
  conversations: Conversation[]
  subagents: Conversation[]
  runningConversationIds: string[]
  approvals: Approval[]
  codexImport: CodexImportSummary | null
  settings: {
    model: string
    permissionMode: PermissionMode
    activeWorkspaceId: string
    activeConversationId: string | null
  }
}

export type DesktopApi = {
  getSnapshot(): Promise<DesktopSnapshot>
  chooseWorkspace(): Promise<Workspace | null>
  addWorkspace(path: string): Promise<Workspace>
  createWorkspace(name: string): Promise<Workspace>
  updateWorkspace(id: string, input: WorkspaceMetadataPatch): Promise<Workspace>
  archiveWorkspace(id: string): Promise<number>
  getExternalCapabilities(): Promise<ExternalCapabilities>
  getCapabilityCenter(): Promise<CapabilityCenterSnapshot>
  configureWechatMcp(token: string): Promise<ExternalCapabilities>
  saveMcpServer(input: McpServerInput): Promise<CapabilityCenterSnapshot>
  setMcpServerEnabled(name: string, scope: McpScope, enabled: boolean): Promise<CapabilityCenterSnapshot>
  testMcpServer(name: string, scope: McpScope): Promise<McpTestResult>
  removeMcpServer(name: string, scope: 'user' | 'project'): Promise<ExternalCapabilities>
  removeWorkspace(id: string): Promise<void>
  activateWorkspace(id: string): Promise<void>
  updateSettings(input: Partial<DesktopSnapshot['settings']>): Promise<void>
  newConversation(): Promise<Conversation>
  importHistory(): Promise<{ imported: number; updated: number }>
  importCodex(): Promise<CodexImportResult>
  detectCodex(): Promise<CodexDetection>
  openCodexImport(): Promise<void>
  selectConversation(id: string): Promise<void>
  updateConversationMetadata(ids: string[], patch: ConversationMetadataPatch): Promise<void>
  deleteConversations(ids: string[]): Promise<void>
  deleteConversation(id: string): Promise<void>
  startSideTask(id: string): Promise<Conversation>
  sendMessage(text: string, files?: FileAttachmentInput[]): Promise<void>
  updateQueuedMessage(conversationId: string, messageId: string, text: string): Promise<void>
  cancelQueuedMessage(conversationId: string, messageId: string): Promise<void>
  flushQueuedMessages(conversationId: string): Promise<void>
  openAttachment(path: string): Promise<void>
  openExternal(url: string): Promise<void>
  readDocument(path: string): Promise<DocumentPreview>
  openDocument(path: string, target?: DocumentOpenTarget): Promise<void>
  saveDocumentAs(path: string): Promise<string | null>
  readDocumentContent(path: string): Promise<string>
  revealDocument(path: string): Promise<void>
  writeClipboard(text: string): Promise<void>
  interrupt(): Promise<void>
  respondApproval(id: string, decision: 'allow_once' | 'always' | 'deny'): Promise<void>
  refreshAuth(): Promise<AuthInfo>
  openWorkspace(id?: string): Promise<void>
  browser: {
    open(url?: string): Promise<BrowserSnapshot>
    close(): Promise<void>
    navigate(url: string): Promise<BrowserSnapshot>
    back(): Promise<void>
    forward(): Promise<void>
    reload(): Promise<void>
    stop(): Promise<void>
    resize(bounds: BrowserBounds): Promise<void>
  }
  onEvent(listener: (event: AstraEvent) => void): () => void
  onRunningChange(listener: (runningConversationIds: string[]) => void): () => void
  onApproval(listener: (approval: Approval) => void): () => void
  onSnapshot(listener: (snapshot: DesktopSnapshot) => void): () => void
  onBrowserState(listener: (state: BrowserSnapshot) => void): () => void
}
