import { EventEmitter } from 'node:events'
import { describe, expect, it, vi } from 'vitest'
import type { UpdateCheckResult, UpdateDownloadedEvent, UpdateInfo } from 'electron-updater'
import { normalizeUpdateFeedUrl, UpdateService, type UpdateUpdater } from '../src/main/update-service'

class FakeUpdater extends EventEmitter implements UpdateUpdater {
  autoDownload = true
  autoInstallOnAppQuit = true
  autoRunAppAfterInstall = true
  allowDowngrade = true
  feedUrls: Array<{ provider: 'generic'; url: string }> = []
  checkResult: UpdateCheckResult | null = null
  checkError: Error | null = null
  downloadError: Error | null = null
  downloadResult: UpdateDownloadedEvent | null = { ...info(), downloadedFile: '/tmp/update.zip' } as UpdateDownloadedEvent
  checkCalls = 0
  downloadCalls = 0

  setFeedURL(options: { provider: 'generic'; url: string }): void { this.feedUrls.push(options) }
  async checkForUpdates(): Promise<UpdateCheckResult | null> {
    this.checkCalls += 1
    if (this.checkError) throw this.checkError
    return this.checkResult
  }
  async downloadUpdate(): Promise<Array<string>> {
    this.downloadCalls += 1
    if (this.downloadError) throw this.downloadError
    await Promise.resolve()
    if (this.downloadResult) this.emit('update-downloaded', this.downloadResult)
    return ['/tmp/update.zip']
  }
}

function info(version = '0.1.1'): UpdateInfo {
  return {
    version,
    files: [{ url: 'update.zip', sha512: 'expected-checksum' }],
    path: 'update.zip',
    sha512: 'expected-checksum',
    releaseDate: new Date(0).toISOString(),
    releaseNotes: '更新说明',
  } as UpdateInfo
}

function result(available = true): UpdateCheckResult {
  return { isUpdateAvailable: available, updateInfo: info(available ? '0.1.1' : '0.1.0'), versionInfo: info() } as UpdateCheckResult
}

function service(options: Partial<ConstructorParameters<typeof UpdateService>[0]> = {}) {
  const updater = new FakeUpdater()
  const instance = new UpdateService({
    packaged: true,
    platform: 'darwin',
    currentVersion: '0.1.0',
    updater,
    now: () => new Date('2026-11-29T00:00:00.000Z'),
    ...options,
  })
  return { instance, updater }
}

describe('update feed validation', () => {
  it('normalizes HTTPS feed URLs and accepts a latest-mac.yml URL', () => {
    expect(normalizeUpdateFeedUrl(' https://updates.example.com/astra/ ')).toBe('https://updates.example.com/astra')
    expect(normalizeUpdateFeedUrl('https://updates.example.com/astra/latest-mac.yml')).toBe('https://updates.example.com/astra')
    expect(normalizeUpdateFeedUrl('http://127.0.0.1:8787/feed', true)).toBe('http://127.0.0.1:8787/feed')
  })

  it('rejects insecure remote feeds and embedded credentials or query tokens', () => {
    expect(() => normalizeUpdateFeedUrl('http://updates.example.com/feed')).toThrow('HTTPS')
    expect(() => normalizeUpdateFeedUrl('https://user:pass@updates.example.com/feed')).toThrow('账号')
    expect(() => normalizeUpdateFeedUrl('https://updates.example.com/feed?token=secret')).toThrow('查询参数')
    expect(() => normalizeUpdateFeedUrl('not-a-url')).toThrow('无效')
  })
})

describe('UpdateService', () => {
  it('requires a configured feed before checking', async () => {
    const { instance, updater } = service()
    expect(instance.snapshot().phase).toBe('unconfigured')
    expect((await instance.check()).phase).toBe('unconfigured')
    expect(updater.checkCalls).toBe(0)
    expect(updater.autoDownload).toBe(false)
    expect(updater.autoInstallOnAppQuit).toBe(false)
    expect(updater.autoRunAppAfterInstall).toBe(false)
    expect(updater.allowDowngrade).toBe(false)
  })

  it('disables updates in development or on unsupported platforms', async () => {
    const development = service({ packaged: false, defaultFeedUrl: 'https://updates.example.com' })
    expect((await development.instance.check()).phase).toBe('unsupported')
    const linux = service({ platform: 'linux', defaultFeedUrl: 'https://updates.example.com' })
    expect((await linux.instance.check()).phase).toBe('unsupported')
  })

  it('surfaces an invalid environment feed without preventing startup', () => {
    const { instance, updater } = service({ defaultFeedUrl: 'http://updates.example.com/feed' })
    expect(instance.snapshot()).toMatchObject({ phase: 'error', feedConfigured: false })
    expect(instance.snapshot().error).toContain('HTTPS')
    expect(updater.feedUrls).toEqual([])
  })

  it('checks for an update without downloading it automatically', async () => {
    const { instance, updater } = service({ defaultFeedUrl: 'https://updates.example.com/feed' })
    updater.checkResult = result()
    const state = await instance.check()
    expect(state).toMatchObject({ phase: 'available', availableVersion: '0.1.1', releaseNotes: '更新说明', canDownload: true, checkedAt: '2026-11-29T00:00:00.000Z' })
    expect(updater.downloadCalls).toBe(0)
    expect(updater.feedUrls).toEqual([{ provider: 'generic', url: 'https://updates.example.com/feed' }])
  })

  it('reports when the installed version is current', async () => {
    const { instance, updater } = service({ defaultFeedUrl: 'https://updates.example.com' })
    updater.checkResult = result(false)
    expect(await instance.check()).toMatchObject({ phase: 'up-to-date', canDownload: false, canInstall: false })
  })

  it('tracks download progress and installs only after download completes', async () => {
    const { instance, updater } = service({ defaultFeedUrl: 'https://updates.example.com' })
    updater.checkResult = result()
    await instance.check()
    const downloading = instance.download()
    updater.emit('download-progress', { percent: 42, bytesPerSecond: 1024, transferred: 42, total: 100 })
    expect(instance.snapshot()).toMatchObject({ phase: 'downloading', progress: { percent: 42, transferred: 42, total: 100 } })
    expect(await downloading).toMatchObject({ phase: 'downloaded', canInstall: true })
    expect(instance.installation()).toEqual({ file: '/tmp/update.zip', sha512: 'expected-checksum', version: '0.1.1', verifyPublisher: true })
    instance.markInstalling()
    expect(instance.installation()).toBeNull()
    expect(instance.snapshot().phase).toBe('installing')
  })

  it('does not start another check while an update is ready to install', async () => {
    const { instance, updater } = service({ defaultFeedUrl: 'https://updates.example.com' })
    updater.checkResult = result()
    await instance.check()
    await instance.download()
    await expect(instance.check()).rejects.toThrow('等待当前更新操作')
    expect(updater.checkCalls).toBe(1)
  })

  it('keeps a failed download retryable', async () => {
    const { instance, updater } = service({ defaultFeedUrl: 'https://updates.example.com' })
    updater.checkResult = result()
    await instance.check()
    updater.downloadError = new Error('network failed')
    expect(await instance.download()).toMatchObject({ phase: 'error', error: 'network failed', availableVersion: '0.1.1', canDownload: true })
    updater.downloadError = null
    expect((await instance.download()).phase).toBe('downloaded')
  })

  it('uses the selected ZIP checksum instead of the checksum for the primary architecture', async () => {
    const { instance, updater } = service({ defaultFeedUrl: 'https://updates.example.com' })
    updater.checkResult = result()
    updater.downloadResult = {
      ...info(),
      path: 'intel.zip',
      sha512: 'intel-hash',
      files: [
        { url: 'intel.zip', sha512: 'intel-hash' },
        { url: 'https://github.com/owner/repo/releases/download/v0.1.1/Astra.Desktop-arm64.zip', sha512: 'arm-hash' },
      ],
      downloadedFile: '/tmp/Astra.Desktop-arm64.zip',
    } as UpdateDownloadedEvent
    await instance.check()
    expect((await instance.download()).canInstall).toBe(true)
    expect(instance.installation()?.sha512).toBe('arm-hash')
  })

  it('rejects a download that never supplies verifiable installation data', async () => {
    const { instance, updater } = service({ defaultFeedUrl: 'https://updates.example.com' })
    updater.checkResult = result()
    updater.downloadResult = null
    await instance.check()
    expect(await instance.download()).toMatchObject({ phase: 'error', canInstall: false, canDownload: true })
    expect(instance.installation()).toBeNull()
  })

  it('allows a cached download to be retried after installation is blocked', async () => {
    const { instance, updater } = service({ runtimeFeedUrl: 'http://127.0.0.1:4321', allowLoopback: true })
    updater.checkResult = result()
    await instance.check()
    await instance.download()
    expect(instance.installation()?.verifyPublisher).toBe(false)
    instance.markInstalling()
    instance.installationFailed(new Error('task still running'))
    expect(instance.snapshot()).toMatchObject({ phase: 'downloaded', canInstall: true, error: 'task still running' })
    expect(updater.downloadCalls).toBe(1)
  })

  it('requires Developer ID verification when a build has an embedded feed, even during a loopback override', async () => {
    const { instance, updater } = service({ defaultFeedUrl: 'https://updates.example.com', runtimeFeedUrl: 'http://127.0.0.1:4321', allowLoopback: true })
    updater.checkResult = result()
    await instance.check()
    await instance.download()
    expect(instance.installation()?.verifyPublisher).toBe(true)
  })

  it('surfaces check errors and allows retry', async () => {
    const { instance, updater } = service({ defaultFeedUrl: 'https://updates.example.com' })
    updater.checkError = new Error('offline')
    expect(await instance.check()).toMatchObject({ phase: 'error', error: 'offline' })
    updater.checkError = null
    updater.checkResult = result(false)
    expect((await instance.check()).phase).toBe('up-to-date')
  })

  it('rejects loopback HTTP without an explicitly enabled test build', () => {
    expect(() => normalizeUpdateFeedUrl('http://127.0.0.1:4321')).toThrow('HTTPS')
  })

  it('deduplicates concurrent checks and pushes immutable snapshots', async () => {
    const { instance, updater } = service({ defaultFeedUrl: 'https://updates.example.com' })
    updater.checkResult = result()
    const listener = vi.fn()
    const unsubscribe = instance.subscribe(listener)
    const first = instance.check()
    const second = instance.check()
    await Promise.all([first, second])
    expect(updater.checkCalls).toBe(1)
    const state = instance.snapshot()
    state.phase = 'error'
    expect(instance.snapshot().phase).toBe('available')
    unsubscribe()
  })
})
