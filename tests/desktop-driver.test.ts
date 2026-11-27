import { describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({
  app: { isPackaged: false },
  screen: { getPrimaryDisplay: () => ({ size: { width: 1440, height: 900 }, scaleFactor: 2 }) },
}))

import { appleScriptString, buildClickScript, buildKeyScript, buildPasteScript, DesktopAutomationDriver } from '../src/main/desktop-driver'

describe('desktop automation driver', () => {
  it('escapes AppleScript strings instead of interpolating executable syntax', () => {
    expect(appleScriptString('say "hello"\nnext')).toBe('"say \\"hello\\"\\nnext"')
    expect(buildPasteScript()).toBe('tell application "System Events" to key code 9 using {command down}')
    expect(buildClickScript(120, 80)).toBe('tell application "System Events" to click at {120, 80}')
  })

  it('builds validated key combinations', () => {
    expect(buildKeyScript('c', ['command'])).toBe('tell application "System Events" to key code 8 using {command down}')
    expect(buildKeyScript('return', [])).toBe('tell application "System Events" to key code 36')
    expect(() => buildKeyScript('c', ['command down'])).toThrow('修饰符无效')
    expect(() => buildKeyScript('not-a-key', [])).toThrow('按键')
  })

  it('blocks automatic input while the user has taken over', async () => {
    const driver = new DesktopAutomationDriver()
    expect(driver.takeover().mode).toBe('human')
    await expect(driver.type('should not run')).rejects.toThrow('人工接管')
    expect(driver.resume().mode).toBe('idle')
    expect(driver.stop().mode).toBe('stopped')
    await expect(driver.type('should not run')).rejects.toThrow('已停止')
    expect(driver.resume().mode).toBe('idle')
  })
})
