import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const electronMock = vi.hoisted(() => {
  const makeEmitter = () => {
    const listeners = new Map<string, Set<(...args: unknown[]) => void>>()
    return {
      on(event: string, listener: (...args: unknown[]) => void) {
        const current = listeners.get(event) || new Set()
        current.add(listener)
        listeners.set(event, current)
      },
      removeListener(event: string, listener: (...args: unknown[]) => void) {
        listeners.get(event)?.delete(listener)
      },
      emit(event: string, ...args: unknown[]) {
        for (const listener of listeners.get(event) || []) listener(...args)
      },
      listenerCount(event: string) {
        return listeners.get(event)?.size || 0
      },
      clear() {
        listeners.clear()
      },
    }
  }
  const session = {
    ...makeEmitter(),
    setPermissionRequestHandler: vi.fn(),
    setPermissionCheckHandler: vi.fn(),
  }
  const contents = {
    ...makeEmitter(),
    getURL: vi.fn(() => 'about:blank'),
    getTitle: vi.fn(() => ''),
    isLoading: vi.fn(() => false),
    loadURL: vi.fn(async () => undefined),
    stop: vi.fn(),
    close: vi.fn(),
    isDestroyed: vi.fn(() => false),
    focus: vi.fn(),
    executeJavaScript: vi.fn(async () => null),
    capturePage: vi.fn(),
    sendInputEvent: vi.fn(),
    downloadURL: vi.fn(),
    setWindowOpenHandler: vi.fn(),
    navigationHistory: { canGoBack: false, canGoForward: false },
  }
  return { session, contents, viewInstances: 0 }
})

vi.mock('node:fs/promises', () => ({
  mkdir: vi.fn(async () => undefined),
  rm: vi.fn(async () => undefined),
  stat: vi.fn(),
  writeFile: vi.fn(async () => undefined),
}))

vi.mock('electron', () => ({
  app: { getPath: () => '/tmp/astra-browser-manager-test' },
  WebContentsView: class {
    webContents = electronMock.contents
    setBounds = vi.fn()
    constructor() {
      electronMock.viewInstances += 1
    }
  },
  session: { fromPartition: () => electronMock.session },
}))

import { BrowserManager } from '../src/main/browser'

function ownerMock() {
  const children: unknown[] = []
  return {
    contentView: {
      children,
      addChildView: (view: unknown) => children.push(view),
      removeChildView: (view: unknown) => children.splice(children.indexOf(view), 1),
    },
    getContentBounds: () => ({ width: 800, height: 600 }),
    isDestroyed: () => false,
    webContents: { send: vi.fn() },
  }
}

function downloadItemMock() {
  const listeners = new Map<string, (...args: unknown[]) => void>()
  return {
    getFilename: () => 'qa.txt',
    setSavePath: vi.fn(),
    getTotalBytes: () => 12,
    getReceivedBytes: () => 0,
    on: (event: string, listener: (...args: unknown[]) => void) => listeners.set(event, listener),
    cancel: vi.fn(),
  }
}

const managers: BrowserManager[] = []

function createManager(): BrowserManager {
  const manager = new BrowserManager(ownerMock() as unknown as Electron.BrowserWindow)
  managers.push(manager)
  return manager
}

beforeEach(() => {
  vi.clearAllMocks()
  electronMock.session.clear()
  electronMock.viewInstances = 0
  electronMock.contents.getURL.mockReturnValue('about:blank')
  electronMock.contents.isLoading.mockReturnValue(false)
  electronMock.contents.executeJavaScript.mockResolvedValue(null)
})

afterEach(() => {
  for (const manager of managers.splice(0)) manager.destroy()
})

describe('BrowserManager automation lifecycle', () => {
  it('does not create a browser view for an already cancelled action', async () => {
    const controller = new AbortController()
    controller.abort()

    await expect(createManager().readPage(controller.signal)).rejects.toThrow('已取消')
    expect(electronMock.viewInstances).toBe(0)
  })

  it('cancels an active download when its automation call is aborted', async () => {
    const manager = createManager()
    const item = downloadItemMock()
    electronMock.contents.downloadURL.mockImplementation(() => {
      electronMock.session.emit('will-download', {}, item)
    })
    const controller = new AbortController()
    const pending = manager.download({ url: 'https://example.com/qa.txt' }, controller.signal)
    const rejection = expect(pending).rejects.toThrow('已取消')
    await vi.waitFor(() => expect(electronMock.contents.downloadURL).toHaveBeenCalled())

    controller.abort()
    await rejection
    expect(item.cancel).toHaveBeenCalled()
  })

  it('resolves selector downloads to a native URL download', async () => {
    const manager = createManager()
    const item = downloadItemMock()
    electronMock.contents.executeJavaScript.mockResolvedValue('http://127.0.0.1:8765/astra-package-download.txt')
    electronMock.contents.downloadURL.mockImplementation(() => {
      electronMock.session.emit('will-download', {}, item)
    })
    const controller = new AbortController()
    const pending = manager.download({ selector: '#download' }, controller.signal)
    const rejection = expect(pending).rejects.toThrow('已取消')
    await vi.waitFor(() => expect(electronMock.contents.downloadURL).toHaveBeenCalledWith('http://127.0.0.1:8765/astra-package-download.txt'))

    controller.abort()
    await rejection
  })

  it('rejects concurrent downloads from one action and cancels both items', async () => {
    const manager = createManager()
    const first = downloadItemMock()
    const second = downloadItemMock()
    electronMock.contents.downloadURL.mockImplementation(() => {
      electronMock.session.emit('will-download', {}, first)
      electronMock.session.emit('will-download', {}, second)
    })

    await expect(manager.download({ url: 'https://example.com/qa.txt' })).rejects.toThrow('同时下载')
    expect(first.cancel).toHaveBeenCalled()
    expect(second.cancel).toHaveBeenCalled()
  })

  it('removes the persistent session download listener when destroyed', () => {
    const first = createManager()
    ;(first as unknown as { ensureView: () => void }).ensureView()
    expect(electronMock.session.listenerCount('will-download')).toBe(1)

    first.destroy()
    expect(electronMock.session.listenerCount('will-download')).toBe(0)

    const second = createManager()
    ;(second as unknown as { ensureView: () => void }).ensureView()
    expect(electronMock.session.listenerCount('will-download')).toBe(1)
  })
})
