import { spawn, type ChildProcess } from 'node:child_process'
import type { AuthInfo } from '@shared/types'

const WAITING_SUMMARY = '请在浏览器中完成 Astra 授权，桌面会自动连接。'

type LoginLauncher = (executable: string) => ChildProcess

interface AstraLoginFlowOptions {
  readStatus: () => Promise<AuthInfo>
  onChange: (auth: AuthInfo) => void | Promise<void>
  launcher?: LoginLauncher
  pollIntervalMs?: number
  timeoutMs?: number
}

function launchLogin(executable: string): ChildProcess {
  return spawn(executable, ['login'], { stdio: ['ignore', 'ignore', 'pipe'] })
}

function waitForSpawn(child: ChildProcess): Promise<void> {
  return new Promise((resolve, reject) => {
    const onSpawn = () => {
      child.off('error', onError)
      resolve()
    }
    const onError = (error: Error) => {
      child.off('spawn', onSpawn)
      reject(error)
    }
    child.once('spawn', onSpawn)
    child.once('error', onError)
  })
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

export class AstraLoginFlow {
  private readonly launcher: LoginLauncher
  private readonly pollIntervalMs: number
  private readonly timeoutMs: number
  private child: ChildProcess | null = null
  private pollTimer: NodeJS.Timeout | null = null
  private timeoutTimer: NodeJS.Timeout | null = null
  private active = false
  private checking = false
  private runId = 0
  private stderr = ''

  constructor(private readonly options: AstraLoginFlowOptions) {
    this.launcher = options.launcher || launchLogin
    this.pollIntervalMs = options.pollIntervalMs ?? 1_500
    this.timeoutMs = options.timeoutMs ?? 5 * 60_000
  }

  get pending(): boolean {
    return this.active
  }

  async start(executable: string): Promise<void> {
    if (this.active) return
    const runId = ++this.runId
    this.active = true
    this.checking = false
    this.stderr = ''
    await this.emit({ signedIn: false, summary: '正在检查 Astra 登录状态…', loginState: 'waiting' })

    try {
      const current = await this.options.readStatus()
      if (!this.isCurrent(runId)) return
      if (current.signedIn) {
        await this.succeed(runId, current)
        return
      }

      await this.emit({ signedIn: false, summary: '正在打开 Astra 登录页…', loginState: 'waiting' })
      const child = this.launcher(executable)
      this.child = child
      child.stderr?.setEncoding('utf8')
      child.stderr?.on('data', (chunk: string) => {
        this.stderr = `${this.stderr}${chunk}`.slice(-4_000)
      })
      child.once('exit', (code) => {
        if (this.child !== child) return
        this.child = null
        void this.fail(runId, new Error(code === 0
          ? '登录流程已结束，请重试。'
          : `Astra 登录进程已退出（代码 ${code ?? '未知'}）。`))
      })
      await waitForSpawn(child)
      if (!this.isCurrent(runId)) {
        child.kill()
        return
      }
      child.on('error', (error) => void this.fail(runId, error))
      this.pollTimer = setInterval(() => void this.check(runId), this.pollIntervalMs)
      this.timeoutTimer = setTimeout(() => {
        void this.fail(runId, new Error('登录等待超时，请重新点击登录。'))
      }, this.timeoutMs)
      await this.emit({ signedIn: false, summary: WAITING_SUMMARY, loginState: 'waiting' })
    } catch (error) {
      await this.fail(runId, error)
    }
  }

  async refresh(): Promise<AuthInfo> {
    const status = await this.options.readStatus()
    if (status.signedIn) this.stop()
    const next: AuthInfo = status.signedIn
      ? { ...status, loginState: 'idle' }
      : this.active
        ? { signedIn: false, summary: WAITING_SUMMARY, loginState: 'waiting' }
        : { ...status, loginState: 'idle' }
    await this.emit(next)
    return next
  }

  stop(): void {
    ++this.runId
    this.active = false
    this.checking = false
    if (this.pollTimer) clearInterval(this.pollTimer)
    if (this.timeoutTimer) clearTimeout(this.timeoutTimer)
    this.pollTimer = null
    this.timeoutTimer = null
    const child = this.child
    this.child = null
    if (child && child.exitCode === null && !child.killed) child.kill()
  }

  private isCurrent(runId: number): boolean {
    return this.active && this.runId === runId
  }

  private async check(runId: number): Promise<void> {
    if (!this.isCurrent(runId) || this.checking) return
    this.checking = true
    try {
      const status = await this.options.readStatus()
      if (this.isCurrent(runId) && status.signedIn) await this.succeed(runId, status)
    } finally {
      if (this.isCurrent(runId)) this.checking = false
    }
  }

  private async succeed(runId: number, status: AuthInfo): Promise<void> {
    if (!this.isCurrent(runId)) return
    this.stop()
    await this.emit({ ...status, signedIn: true, loginState: 'idle' })
  }

  private async fail(runId: number, cause: unknown): Promise<void> {
    if (!this.isCurrent(runId)) return
    let status: AuthInfo | null = null
    try {
      status = await this.options.readStatus()
    } catch {
      // The original login error is more useful than a secondary status error.
    }
    if (!this.isCurrent(runId)) return
    if (status?.signedIn) {
      await this.succeed(runId, status)
      return
    }
    const outputLine = this.stderr.trim().split(/\r?\n/).map((line) => line.trim()).filter(Boolean).at(-1)
    const detail = (outputLine || errorText(cause)).slice(-500)
    this.stop()
    await this.emit({ signedIn: false, summary: `Astra 登录未完成：${detail}`, loginState: 'error' })
  }

  private async emit(auth: AuthInfo): Promise<void> {
    await this.options.onChange(auth)
  }
}
