import path from 'node:path'
import type { Conversation, DesktopSnapshot, Workspace } from '@shared/types'
import { orderWorkspaces } from './workspace-metadata'

export const DESKTOP_WORKSPACES = [
  { name: 'matirxflow', directory: 'matirxflow' },
  { name: 'cocos dashboard', directory: 'cocos dashboard' },
  { name: 'sci', directory: 'sci' },
  { name: 'myyyywork', directory: 'mywork' },
  { name: 'autotest', directory: 'autotest' },
  { name: 'OpenMausBot test', directory: 'OpenMausBot test' },
  { name: 'A to A', directory: 'A to A' },
] as const

interface WorkspaceState {
  workspaces: Workspace[]
  conversations: Conversation[]
  settings: DesktopSnapshot['settings']
}

export interface WorkspacePolicyResult extends WorkspaceState {
  changed: boolean
  archivedWorkspaces: Workspace[]
  archivedConversations: Conversation[]
}

function preferredWorkspaceDefinition(workspacePath: string) {
  const directory = path.basename(path.resolve(workspacePath))
  return DESKTOP_WORKSPACES.find((item) => item.directory === directory)
}

export function workspaceDefinition(workspacePath: string) {
  const resolved = path.resolve(workspacePath)
  const preferred = preferredWorkspaceDefinition(resolved)
  if (preferred) return preferred
  const name = path.basename(resolved) || resolved
  return { name, directory: name }
}

export function isAllowedWorkspacePath(workspacePath: string): boolean {
  return Boolean(preferredWorkspaceDefinition(workspacePath))
}

function definitionForWorkspace(workspace: Workspace) {
  return DESKTOP_WORKSPACES.find((item) => item.name === workspace.name || item.directory === path.basename(workspace.path))
}

export function selectDesktopWorkspaces(workspaces: Workspace[]): Workspace[] {
  const preferred = workspaces.filter((workspace) => !workspace.managed).flatMap((workspace) => {
    const definition = definitionForWorkspace(workspace)
    return definition ? [{ workspace, definition }] : []
  })
    .sort((a, b) => DESKTOP_WORKSPACES.indexOf(a.definition) - DESKTOP_WORKSPACES.indexOf(b.definition))
    .map(({ workspace, definition }) => workspace.nameCustomized || workspace.name === definition.name ? workspace : { ...workspace, name: definition.name })
  const managed = workspaces.filter((workspace) => workspace.managed)
    .slice()
    .sort((a, b) => a.name.localeCompare(b.name, 'zh-CN'))
  return orderWorkspaces([...preferred, ...managed])
}

export function applyWorkspacePolicy(data: WorkspaceState): WorkspacePolicyResult {
  const workspaces = selectDesktopWorkspaces(data.workspaces)
  const workspaceIds = new Set(workspaces.map((workspace) => workspace.id))
  const conversations = data.conversations.filter((conversation) => workspaceIds.has(conversation.workspaceId))
  const activeWorkspaceId = workspaceIds.has(data.settings.activeWorkspaceId)
    ? data.settings.activeWorkspaceId
    : workspaces[0]?.id || ''
  const activeConversation = conversations.find((conversation) => conversation.id === data.settings.activeConversationId && conversation.workspaceId === activeWorkspaceId)
  const settings = {
    ...data.settings,
    activeWorkspaceId,
    activeConversationId: activeConversation?.id || null,
  }
  const changed = workspaces.length !== data.workspaces.length
    || workspaces.some((workspace, index) => workspace.id !== data.workspaces[index]?.id || workspace.name !== data.workspaces[index]?.name)
    || conversations.length !== data.conversations.length
    || settings.activeWorkspaceId !== data.settings.activeWorkspaceId
    || settings.activeConversationId !== data.settings.activeConversationId

  return {
    workspaces,
    conversations,
    settings,
    changed,
    archivedWorkspaces: changed ? data.workspaces.filter((workspace) => !workspaceIds.has(workspace.id)) : [],
    archivedConversations: changed ? data.conversations.filter((conversation) => !workspaceIds.has(conversation.workspaceId)) : [],
  }
}
