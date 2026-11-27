import { contextBridge, ipcRenderer } from 'electron'
import type { DesktopApi } from '@shared/types'

const api: DesktopApi = {
  getSnapshot: () => ipcRenderer.invoke('astra:getSnapshot'),
  chooseWorkspace: () => ipcRenderer.invoke('astra:chooseWorkspace'),
  addWorkspace: (path) => ipcRenderer.invoke('astra:addWorkspace', path),
  createWorkspace: (name) => ipcRenderer.invoke('astra:createWorkspace', name),
  updateWorkspace: (id, input) => ipcRenderer.invoke('astra:updateWorkspace', id, input),
  archiveWorkspace: (id) => ipcRenderer.invoke('astra:archiveWorkspace', id),
  getExternalCapabilities: () => ipcRenderer.invoke('astra:getExternalCapabilities'),
  configureWechatMcp: (token) => ipcRenderer.invoke('astra:configureWechatMcp', token),
  testMcpServer: (name, scope) => ipcRenderer.invoke('astra:testMcpServer', name, scope),
  removeMcpServer: (name, scope) => ipcRenderer.invoke('astra:removeMcpServer', name, scope),
  removeWorkspace: (id) => ipcRenderer.invoke('astra:removeWorkspace', id),
  activateWorkspace: (id) => ipcRenderer.invoke('astra:activateWorkspace', id),
  updateSettings: (input) => ipcRenderer.invoke('astra:updateSettings', input),
  newConversation: () => ipcRenderer.invoke('astra:newConversation'),
  importHistory: () => ipcRenderer.invoke('astra:importHistory'),
  importCodex: () => ipcRenderer.invoke('astra:importCodex'),
  detectCodex: () => ipcRenderer.invoke('astra:detectCodex'),
  openCodexImport: () => ipcRenderer.invoke('astra:openCodexImport'),
  selectConversation: (id) => ipcRenderer.invoke('astra:selectConversation', id),
  updateConversationMetadata: (ids, patch) => ipcRenderer.invoke('astra:updateConversationMetadata', ids, patch),
  deleteConversations: (ids) => ipcRenderer.invoke('astra:deleteConversations', ids),
  deleteConversation: (id) => ipcRenderer.invoke('astra:deleteConversation', id),
  startSideTask: (id) => ipcRenderer.invoke('astra:startSideTask', id),
  branchFromMessage: (conversationId, messageId) => ipcRenderer.invoke('astra:branchFromMessage', conversationId, messageId),
  resendMessage: (conversationId, messageId, text) => ipcRenderer.invoke('astra:resendMessage', conversationId, messageId, text),
  regenerateMessage: (conversationId, messageId) => ipcRenderer.invoke('astra:regenerateMessage', conversationId, messageId),
  sendMessage: (text, files) => ipcRenderer.invoke('astra:sendMessage', text, files),
  updateQueuedMessage: (conversationId, messageId, text) => ipcRenderer.invoke('astra:updateQueuedMessage', conversationId, messageId, text),
  cancelQueuedMessage: (conversationId, messageId) => ipcRenderer.invoke('astra:cancelQueuedMessage', conversationId, messageId),
  flushQueuedMessages: (conversationId) => ipcRenderer.invoke('astra:flushQueuedMessages', conversationId),
  interrupt: () => ipcRenderer.invoke('astra:interrupt'),
  respondApproval: (id, decision) => ipcRenderer.invoke('astra:respondApproval', id, decision),
  refreshAuth: () => ipcRenderer.invoke('astra:refreshAuth'),
  openWorkspace: (id) => ipcRenderer.invoke('astra:openWorkspace', id),
  openAttachment: (path) => ipcRenderer.invoke('astra:openAttachment', path),
  openExternal: (url) => ipcRenderer.invoke('astra:openExternal', url),
  readDocument: (path) => ipcRenderer.invoke('astra:readDocument', path),
  openDocument: (path, target) => ipcRenderer.invoke('astra:openDocument', path, target),
  saveDocumentAs: (path) => ipcRenderer.invoke('astra:saveDocumentAs', path),
  readDocumentContent: (path) => ipcRenderer.invoke('astra:readDocumentContent', path),
  revealDocument: (path) => ipcRenderer.invoke('astra:revealDocument', path),
  writeClipboard: (text) => ipcRenderer.invoke('astra:writeClipboard', text),
  exportConversation: (id, format) => ipcRenderer.invoke('astra:exportConversation', id, format),
  browser: {
    open: (url) => ipcRenderer.invoke('astra:browser.open', url),
    close: () => ipcRenderer.invoke('astra:browser.close'),
    navigate: (url) => ipcRenderer.invoke('astra:browser.navigate', url),
    back: () => ipcRenderer.invoke('astra:browser.back'),
    forward: () => ipcRenderer.invoke('astra:browser.forward'),
    reload: () => ipcRenderer.invoke('astra:browser.reload'),
    stop: () => ipcRenderer.invoke('astra:browser.stop'),
    resize: (bounds) => ipcRenderer.invoke('astra:browser.resize', bounds),
  },
  onEvent: (listener) => subscribe('astra:event', listener),
  onRunningChange: (listener) => subscribe('astra:running', listener),
  onApproval: (listener) => subscribe('astra:approval', listener),
  onSnapshot: (listener) => subscribe('astra:snapshot', listener),
  onBrowserState: (listener) => subscribe('astra:browserState', listener),
}

function subscribe<T>(channel: string, listener: (value: T) => void): () => void {
  const handler = (_event: Electron.IpcRendererEvent, value: T) => listener(value)
  ipcRenderer.on(channel, handler)
  return () => ipcRenderer.removeListener(channel, handler)
}

contextBridge.exposeInMainWorld('astraDesktop', api)
