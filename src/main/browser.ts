import { BrowserWindow, WebContentsView, session } from 'electron'
import type { BrowserBounds, BrowserSnapshot } from '@shared/types'
import { DEFAULT_BROWSER_URL, isAllowedBrowserUrl, normalizeBrowserUrl } from './browser-policy'

const BROWSER_PARTITION = 'persist:astra-browser'
const INITIAL_BOUNDS: BrowserBounds = { x: 0, y: 0, width: 800, height: 600 }

export class BrowserManager {
  private view: WebContentsView | null = null
  private bounds = INITIAL_BOUNDS
  private attached = false
  private error = ''

  constructor(private readonly owner: BrowserWindow) {}

  async open(url = DEFAULT_BROWSER_URL): Promise<BrowserSnapshot> {
    this.ensureView()
    this.attach()
    const contents = this.view!.webContents
    if (!contents.getURL() || contents.getURL() === 'about:blank') this.startNavigation(normalizeBrowserUrl(url))
    return this.state()
  }

  async close(): Promise<void> {
    if (!this.view) return
    if (!this.owner.isDestroyed() && this.owner.contentView.children.includes(this.view)) {
      this.owner.contentView.removeChildView(this.view)
    }
    this.attached = false
  }

  async navigate(value: string): Promise<BrowserSnapshot> {
    const url = normalizeBrowserUrl(value)
    this.ensureView()
    this.startNavigation(url)
    return this.state()
  }

  async back(): Promise<void> {
    this.view?.webContents.goBack()
  }

  async forward(): Promise<void> {
    this.view?.webContents.goForward()
  }

  async reload(): Promise<void> {
    this.view?.webContents.reload()
  }

  async stop(): Promise<void> {
    this.view?.webContents.stop()
  }

  async resize(input: BrowserBounds): Promise<void> {
    if (![input.x, input.y, input.width, input.height].every(Number.isFinite) || input.width <= 0 || input.height <= 0) {
      throw new Error('浏览器视口尺寸无效。')
    }
    const content = this.owner.getContentBounds()
    const x = Math.max(0, Math.min(Math.round(input.x), content.width))
    const y = Math.max(0, Math.min(Math.round(input.y), content.height))
    const width = Math.max(1, Math.min(Math.round(input.width), content.width - x))
    const height = Math.max(1, Math.min(Math.round(input.height), content.height - y))
    this.bounds = { x, y, width, height }
    if (this.view && this.attached) this.view.setBounds(this.bounds)
  }

  destroy(): void {
    const view = this.view
    this.view = null
    this.attached = false
    if (view) {
      if (!this.owner.isDestroyed() && this.owner.contentView.children.includes(view)) {
        this.owner.contentView.removeChildView(view)
      }
      if (!view.webContents.isDestroyed()) view.webContents.close()
    }
  }

  private ensureView(): WebContentsView {
    if (this.view) return this.view
    const view = new WebContentsView({
      webPreferences: {
        partition: BROWSER_PARTITION,
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        webviewTag: false,
      },
    })
    this.view = view
    const contents = view.webContents
    const browserSession = session.fromPartition(BROWSER_PARTITION)
    browserSession.setPermissionRequestHandler((_contents, _permission, callback) => callback(false))
    browserSession.setPermissionCheckHandler(() => false)
    browserSession.on('will-download', (event) => {
      event.preventDefault()
      this.error = '内置浏览器暂不支持下载文件。'
      this.emitState()
    })

    contents.setWindowOpenHandler(({ url }) => {
      if (isAllowedBrowserUrl(url)) {
        this.startNavigation(url)
        return { action: 'deny' }
      }
      return { action: 'deny' }
    })
    contents.on('will-navigate', (event, url) => {
      if (!isAllowedBrowserUrl(url)) {
        event.preventDefault()
        this.error = '已阻止不安全的跳转。'
        this.emitState()
      }
    })
    contents.on('did-start-loading', () => {
      this.error = ''
      this.emitState()
    })
    contents.on('did-stop-loading', () => this.emitState())
    contents.on('did-navigate', () => this.emitState())
    contents.on('did-navigate-in-page', () => this.emitState())
    contents.on('page-title-updated', () => this.emitState())
    contents.on('did-fail-load', (_event, code, description, _url, isMainFrame) => {
      if (isMainFrame && code !== -3) {
        this.error = description || '页面加载失败。'
        this.emitState()
      }
    })
    contents.on('render-process-gone', (_event, details) => {
      this.error = details.reason === 'killed' ? '页面进程已停止。' : '页面渲染进程异常退出。'
      this.emitState()
    })
    return view
  }

  private attach(): void {
    if (!this.view) return
    if (!this.owner.contentView.children.includes(this.view)) this.owner.contentView.addChildView(this.view)
    this.view.setBounds(this.bounds)
    this.attached = true
  }

  private startNavigation(url: string): void {
    this.error = ''
    void this.view!.webContents.loadURL(url).catch((error: unknown) => {
      const text = error instanceof Error ? error.message : String(error)
      if (/ERR_ABORTED.*\(-3\)/i.test(text)) return
      this.error = text
      this.emitState()
    })
    this.emitState()
  }

  private state(): BrowserSnapshot {
    const contents = this.view?.webContents
    return {
      url: contents?.getURL() || '',
      title: contents?.getTitle() || '',
      loading: contents?.isLoading() || false,
      canGoBack: contents?.navigationHistory.canGoBack() || false,
      canGoForward: contents?.navigationHistory.canGoForward() || false,
      error: this.error,
    }
  }

  private emitState(): void {
    if (this.owner.isDestroyed()) return
    this.owner.webContents.send('astra:browserState', this.state())
  }
}
