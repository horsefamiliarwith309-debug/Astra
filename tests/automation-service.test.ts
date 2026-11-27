import { describe, expect, it, vi } from 'vitest'
import type { BrowserManager } from '../src/main/browser'
import type { DesktopAutomationDriver } from '../src/main/desktop-driver'
import { AutomationService } from '../src/main/automation-service'

function browserMock() {
  return {
    open: vi.fn().mockResolvedValue({ url: 'https://example.com' }),
    navigateAndWait: vi.fn().mockResolvedValue({ url: 'https://example.com' }),
    readPage: vi.fn().mockResolvedValue({ text: 'page' }),
    screenshot: vi.fn().mockResolvedValue({ path: '/app/screenshot.png' }),
    click: vi.fn().mockResolvedValue({ x: 10, y: 20 }),
    type: vi.fn().mockResolvedValue({ length: 5 }),
    download: vi.fn().mockResolvedValue({ path: '/app/download.txt' }),
  }
}

function desktopMock() {
  return {
    listApps: vi.fn().mockResolvedValue(['TextEdit']),
    activate: vi.fn().mockResolvedValue({ app: 'TextEdit' }),
    screenshot: vi.fn().mockResolvedValue({ path: '/app/desktop.png' }),
    click: vi.fn().mockResolvedValue({ x: 10, y: 20 }),
    type: vi.fn().mockResolvedValue({ length: 5 }),
    key: vi.fn().mockResolvedValue({ key: 'c' }),
    takeover: vi.fn().mockReturnValue({ mode: 'human' }),
    stop: vi.fn().mockReturnValue({ mode: 'idle' }),
  }
}

describe('AutomationService', () => {
  it('opens the visible browser before model browser actions', async () => {
    const browser = browserMock()
    const desktop = desktopMock()
    const showBrowser = vi.fn().mockResolvedValue(undefined)
    const service = new AutomationService(browser as unknown as BrowserManager, desktop as unknown as DesktopAutomationDriver, showBrowser)

    await service.execute('browser_navigate', { url: 'https://example.com' })
    await service.execute('browser_click', { text: 'Continue' })
    expect(showBrowser).toHaveBeenCalledTimes(2)
    expect(browser.navigateAndWait).toHaveBeenCalledWith('https://example.com')
    expect(browser.click).toHaveBeenCalledWith({ selector: undefined, text: 'Continue', x: undefined, y: undefined })
  })

  it('routes desktop input and takeover to the independent driver', async () => {
    const browser = browserMock()
    const desktop = desktopMock()
    const service = new AutomationService(browser as unknown as BrowserManager, desktop as unknown as DesktopAutomationDriver)

    await service.execute('desktop_activate', { app: 'TextEdit' })
    await service.execute('desktop_key', { key: 'c', modifiers: ['command'] })
    expect(desktop.activate).toHaveBeenCalledWith('TextEdit', undefined)
    expect(desktop.key).toHaveBeenCalledWith('c', ['command'], undefined)
    await expect(service.execute('desktop_takeover', {})).resolves.toEqual({ mode: 'human' })
    await expect(service.execute('desktop_type', {})).rejects.toThrow('文本无效')
  })
})
