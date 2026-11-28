import { spawn } from 'node:child_process'
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import type { EventEmitter } from 'node:events'
import { tmpdir } from 'node:os'
import path from 'node:path'
import type { VoiceInputLocale, VoiceInputResult, VoiceInputState } from '../shared/types'

export const SPEECH_HELPER_NAME = 'astra-speech'
export const SPEECH_HELPER_BUNDLE_NAME = 'astra-speech.app'
const SPEECH_HELPER_RELATIVE_PATH = path.join(SPEECH_HELPER_BUNDLE_NAME, 'Contents', 'MacOS', SPEECH_HELPER_NAME)
export const MAX_RECORDING_MS = 10 * 60 * 1_000
export const FAKE_SPEECH_TRANSCRIPT = '这是一段用于验证桌面语音输入功能的确定性中文转写文本。它包含标点、数字 2026 和中英文混合的 Astra Desktop，方便测试长文本在停止录音后完整返回，同时不会访问麦克风，也不会把音频发送到云端。'

export const SPEECH_ERROR_CODES = [
  'microphone_denied',
  'speech_denied',
  'offline_unavailable',
  'recognizer_unavailable',
  'helper_missing',
  'audio_failed',
  'empty_transcript',
  'timeout',
  'cancelled',
] as const

export type SpeechErrorCode = typeof SPEECH_ERROR_CODES[number]
export type SpeechHelperEvent =
  | { type: 'ready' | 'cancelled' }
  | { type: 'recording'; locale: VoiceInputLocale; elapsedMs: number }
  | { type: 'state'; status: 'requesting' | 'recording' | 'transcribing'; locale: VoiceInputLocale; elapsedMs: number }
  | { type: 'result'; text: string; durationMs: number }
  | { type: 'error'; code: string; message: string; status?: 'error'; locale?: VoiceInputLocale; elapsedMs?: number }

export class SpeechInputError extends Error {
  readonly code?: SpeechErrorCode

  constructor(message: string, code?: SpeechErrorCode) {
    super(message)
    this.name = 'SpeechInputError'
    this.code = code
  }
}

export function isSpeechErrorCode(value: unknown): value is SpeechErrorCode {
  return typeof value === 'string' && (SPEECH_ERROR_CODES as readonly string[]).includes(value)
}

export function normalizeSpeechError(code: unknown, message?: unknown): SpeechInputError {
  const normalized = isSpeechErrorCode(code) ? code : 'audio_failed'
  return new SpeechInputError(typeof message === 'string' && message.trim() ? message : normalized, normalized)
}

/** Parses one complete stdout line. Malformed/partial lines are ignored by the runner. */
export function parseSpeechHelperEvent(line: string): SpeechHelperEvent | null {
  let value: unknown
  try {
    value = JSON.parse(line)
  } catch {
    return null
  }
  if (!value || typeof value !== 'object') return null
  const event = value as Record<string, unknown>
  if (typeof event.type !== 'string') return null
  if (event.type === 'ready' || event.type === 'cancelled') return { type: event.type }
  if (event.type === 'recording') {
    if (event.locale !== 'zh-CN' && event.locale !== 'en-US') return null
    return { type: 'recording', locale: event.locale, elapsedMs: nonNegativeInteger(event.elapsedMs) }
  }
  if (event.type === 'state') {
    if ((event.status !== 'requesting' && event.status !== 'recording' && event.status !== 'transcribing') ||
        (event.locale !== 'zh-CN' && event.locale !== 'en-US')) return null
    return { type: 'state', status: event.status, locale: event.locale, elapsedMs: nonNegativeInteger(event.elapsedMs) }
  }
  if (event.type === 'result') {
    if (typeof event.text !== 'string' || typeof event.durationMs !== 'number' || !Number.isFinite(event.durationMs)) return null
    return { type: 'result', text: event.text, durationMs: Math.max(0, Math.round(event.durationMs)) }
  }
  if (event.type === 'error') {
    return {
      type: 'error',
      code: typeof event.code === 'string' ? event.code : 'audio_failed',
      message: typeof event.message === 'string' ? event.message : 'Speech helper failed.',
      status: event.status === 'error' ? 'error' : undefined,
      locale: event.locale === 'en-US' ? 'en-US' : event.locale === 'zh-CN' ? 'zh-CN' : undefined,
      elapsedMs: typeof event.elapsedMs === 'number' ? nonNegativeInteger(event.elapsedMs) : undefined,
    }
  }
  return null
}

function nonNegativeInteger(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? Math.max(0, Math.round(value)) : 0
}

export interface SpeechHelperProcess extends EventEmitter {
  stdout?: {
    setEncoding?(encoding: string): unknown
    on(event: 'data', listener: (chunk: string) => void): unknown
    on(event: 'error', listener: (error: Error) => void): unknown
  }
  stdin: {
    write(chunk: string): unknown
    end(): void
    on?(event: 'error', listener: (error: Error) => void): unknown
  }
  kill(signal?: NodeJS.Signals | number): boolean
}

export type SpeechProcessFactory = (
  command: string,
  args: readonly string[],
  options: { env: NodeJS.ProcessEnv; stdio: ['pipe', 'pipe', 'ignore'] },
) => SpeechHelperProcess

interface SpeechRunner {
  stop(): Promise<VoiceInputResult>
  cancel(): void
  dispose(): void
}

export interface SpeechServiceOptions {
  /** Explicit path is useful for tests and development overrides. */
  helperPath?: string
  env?: NodeJS.ProcessEnv
  platform?: NodeJS.Platform
  packaged?: boolean
  resourcesPath?: string
  mainDirectory?: string
  spawnProcess?: SpeechProcessFactory
  tempRoot?: string
  initialLocale?: VoiceInputLocale
}

interface RunnerCallbacks {
  onEvent(event: SpeechHelperEvent): void
  onError(error: SpeechInputError): void
  onExit(): void
}

export function resolveSpeechHelperPath(options: SpeechServiceOptions = {}): string {
  if (options.helperPath) return path.resolve(options.helperPath)
  const platform = options.platform ?? process.platform
  if (platform !== 'darwin') return ''
  if (options.packaged) {
    const resourcesPath = options.resourcesPath ?? process.resourcesPath
    return resourcesPath ? path.join(resourcesPath, 'app.asar.unpacked', 'out', 'main', SPEECH_HELPER_RELATIVE_PATH) : ''
  }
  const mainDirectory = options.mainDirectory ?? (typeof __dirname === 'string' ? __dirname : path.join(process.cwd(), 'out', 'main'))
  return path.join(mainDirectory, SPEECH_HELPER_RELATIVE_PATH)
}

class HelperRunner implements SpeechRunner {
  private child?: SpeechHelperProcess
  private buffer = ''
  private settled = false
  private stopPromise?: Promise<VoiceInputResult>
  private resolveStop?: (result: VoiceInputResult) => void
  private rejectStop?: (error: unknown) => void
  private closed = false
  private constructing = true
  private pendingEvents: SpeechHelperEvent[] = []

  constructor(
    helperPath: string,
    locale: VoiceInputLocale,
    env: NodeJS.ProcessEnv,
    spawnProcess: SpeechProcessFactory,
    private readonly callbacks: RunnerCallbacks,
  ) {
    try {
      this.child = spawnProcess(helperPath, [], { env, stdio: ['pipe', 'pipe', 'ignore'] })
    } catch {
      callbacks.onError(new SpeechInputError('The speech helper could not start.', 'helper_missing'))
      callbacks.onExit()
      return
    }
    this.child.stdout?.setEncoding?.('utf8')
    this.child.stdout?.on('data', (chunk: string) => this.consume(chunk))
    this.child.stdout?.on('error', () => this.failStream())
    this.child.stdin.on?.('error', () => this.failStream())
    this.child.on('error', () => {
      if (this.settled) return
      const error = new SpeechInputError('The speech helper is missing or could not start.', 'helper_missing')
      this.finish(error)
      this.callbacks.onError(error)
      this.callbacks.onExit()
    })
    this.child.on('close', () => {
      this.closed = true
      const completed = this.settled
      this.finish(new SpeechInputError('The speech helper exited before completing recognition.', 'audio_failed'))
      if (!completed) this.callbacks.onExit()
    })
    this.send({ type: 'start', locale })
    this.constructing = false
    queueMicrotask(() => {
      for (const event of this.pendingEvents.splice(0)) this.consumeEvent(event)
    })
  }

  stop(): Promise<VoiceInputResult> {
    if (this.stopPromise) return this.stopPromise
    if (this.settled) return Promise.reject(new SpeechInputError('No recording is active.'))
    this.stopPromise = new Promise<VoiceInputResult>((resolve, reject) => {
      this.resolveStop = resolve
      this.rejectStop = reject
    })
    try {
      this.send({ type: 'stop' })
    } catch (error) {
      this.finish(normalizeSpeechError(undefined, error instanceof Error ? error.message : undefined))
    }
    return this.stopPromise
  }

  cancel(): void {
    if (!this.settled && !this.closed) {
      try { this.send({ type: 'cancel' }) } catch { /* Dispose below is best-effort. */ }
    }
  }

  dispose(): void {
    const wasSettled = this.settled
    this.cancel()
    this.closed = true
    try { this.child?.stdin.end() } catch { /* Already closed. */ }
    // SIGTERM is handled by Swift and performs its own audio cleanup first.
    this.child?.kill('SIGTERM')
    const error = new SpeechInputError('Voice input was cancelled.', 'cancelled')
    this.finish(error)
    if (!wasSettled) this.callbacks.onError(error)
  }

  private failStream(): void {
    if (this.settled) return
    const error = new SpeechInputError('Communication with the speech helper failed.', 'audio_failed')
    this.finish(error)
    this.callbacks.onError(error)
    this.callbacks.onExit()
  }

  private consume(chunk: string): void {
    this.buffer += chunk
    if (this.buffer.length > 1_000_000) {
      this.buffer = ''
      const error = new SpeechInputError('The speech helper returned an invalid protocol response.', 'audio_failed')
      this.finish(error)
      this.callbacks.onError(error)
      this.callbacks.onExit()
      return
    }
    let newline = this.buffer.indexOf('\n')
    while (newline >= 0) {
      const line = this.buffer.slice(0, newline).trim()
      this.buffer = this.buffer.slice(newline + 1)
      const event = parseSpeechHelperEvent(line)
      if (event) this.consumeEvent(event)
      newline = this.buffer.indexOf('\n')
    }
  }

  private consumeEvent(event: SpeechHelperEvent): void {
    if (this.constructing) {
      this.pendingEvents.push(event)
      return
    }
    if (this.settled) return
    if (event.type === 'error') {
      const error = normalizeSpeechError(event.code, event.message)
      this.finish(error)
      this.callbacks.onError(error)
      this.callbacks.onExit()
    } else if (event.type === 'result') {
      if (!event.text.trim()) {
        const error = new SpeechInputError('No speech was recognized.', 'empty_transcript')
        this.finish(error)
        this.callbacks.onError(error)
        this.callbacks.onExit()
      } else {
        this.finish(new SpeechInputError('No speech was recognized.', 'empty_transcript'), { text: event.text, durationMs: event.durationMs })
      }
    } else if (event.type === 'cancelled') {
      const error = new SpeechInputError('Voice input was cancelled.', 'cancelled')
      this.finish(error)
      this.callbacks.onError(error)
      this.callbacks.onExit()
    } else {
      this.callbacks.onEvent(event)
    }
  }

  private finish(error: unknown, result?: VoiceInputResult): void {
    if (this.settled) return
    this.settled = true
    if (result) this.resolveStop?.(result)
    else this.rejectStop?.(error)
    this.resolveStop = undefined
    this.rejectStop = undefined
  }

  private send(message: object): void {
    if (!this.child || this.closed) throw new Error('The speech helper is not running.')
    this.child.stdin.write(`${JSON.stringify(message)}\n`)
  }
}

interface ActiveSession {
  stop(): Promise<VoiceInputResult>
  dispose(): void
  startedAt?: number
  progressTimer?: ReturnType<typeof setInterval>
}

const wait = (ms: number): Promise<void> => new Promise(resolve => setTimeout(resolve, ms))

/**
 * Main-process voice controller. No Electron import is needed, so it can also be
 * instantiated by tests and CDP harnesses. Subscribe returns an unsubscribe function.
 */
export class VoiceInputService {
  private locale: VoiceInputLocale
  private state: VoiceInputState
  private readonly listeners = new Set<(state: VoiceInputState) => void>()
  private session?: ActiveSession
  private startingRunner?: SpeechRunner
  private generation = 0
  private disposed = false
  private readonly options: SpeechServiceOptions
  private readonly spawnProcess: SpeechProcessFactory
  private readonly env: NodeJS.ProcessEnv

  constructor(options: SpeechServiceOptions = {}) {
    this.options = options
    this.locale = options.initialLocale ?? 'zh-CN'
    this.state = { status: 'idle', locale: this.locale, elapsedMs: 0 }
    this.env = options.env ?? process.env
    this.spawnProcess = options.spawnProcess ?? ((command, args, spawnOptions) => spawn(command, [...args], spawnOptions))
  }

  snapshot(): VoiceInputState {
    return { ...this.state }
  }

  subscribe(listener: (state: VoiceInputState) => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  async start(locale: VoiceInputLocale = this.locale): Promise<VoiceInputState> {
    if (this.disposed) throw new Error('Voice input service is disposed.')
    if (locale !== 'zh-CN' && locale !== 'en-US') throw new Error('Unsupported voice input locale.')
    if (this.session || (this.state.status !== 'idle' && this.state.status !== 'error')) throw new Error('Voice input is already active.')
    this.locale = locale
    const generation = ++this.generation
    this.setState({ status: 'requesting', locale, elapsedMs: 0 })

    try {
      if (this.env.ASTRA_DESKTOP_FAKE_SPEECH === '1') {
        return await this.startFake(locale)
      }
      const helperPath = resolveSpeechHelperPath(this.options)
      if (!helperPath || !existsSync(helperPath)) {
        throw new SpeechInputError('The native speech helper is missing. Rebuild Astra Desktop.', 'helper_missing')
      }
      const session = await new Promise<ActiveSession>((resolve, reject) => {
        let runner: HelperRunner | undefined
        let startedAt: number | undefined
        let progressTimer: ReturnType<typeof setInterval> | undefined
        let settled = false
        let finished = false
        let stopRequested = false
        const cleanup = (): void => {
          if (progressTimer) clearInterval(progressTimer)
          progressTimer = undefined
          runner?.dispose()
          if (runner && this.startingRunner === runner) this.startingRunner = undefined
        }
        const fail = (error: unknown): void => {
          if (finished) return
          finished = true
          settled = true
          cleanup()
          reject(error instanceof SpeechInputError ? error : normalizeSpeechError(undefined, error instanceof Error ? error.message : undefined))
        }
        const failActiveSession = (error: unknown): void => {
          const alreadyFinished = finished
          const recordingStarted = settled
          fail(error)
          if (!alreadyFinished && recordingStarted && !stopRequested && generation === this.generation && !this.disposed) {
            this.fail(error instanceof SpeechInputError ? error : normalizeSpeechError(undefined, error instanceof Error ? error.message : undefined))
          }
        }
        const callbacks: RunnerCallbacks = {
          onEvent: event => {
            if (generation !== this.generation || this.disposed) {
              cleanup()
              reject(new SpeechInputError('Voice input was cancelled.', 'cancelled'))
              return
            }
            if (finished) return
            if ((event.type === 'state' && event.status === 'recording') || event.type === 'recording') {
              if (settled) return
              startedAt = Date.now()
              if (!progressTimer) {
                progressTimer = setInterval(() => {
                  if (startedAt) this.setState({ status: 'recording', locale, elapsedMs: Math.min(MAX_RECORDING_MS, Date.now() - startedAt) })
                }, 250)
              }
              this.setState({ status: 'recording', locale, elapsedMs: nonNegativeInteger(event.elapsedMs) })
              settled = true
              if (runner && this.startingRunner === runner) this.startingRunner = undefined
              resolve({
                startedAt, progressTimer,
                stop: () => {
                  if (!runner) return Promise.reject(new SpeechInputError('No recording is active.'))
                  stopRequested = true
                  return runner.stop()
                },
                dispose: cleanup,
              })
            } else if (event.type === 'state') {
              this.setState({ status: event.status, locale: event.locale, elapsedMs: event.elapsedMs })
            }
          },
          onError: error => failActiveSession(error),
          onExit: () => {
            if (generation !== this.generation || this.disposed) {
              failActiveSession(new SpeechInputError('Voice input was cancelled.', 'cancelled'))
            } else {
              failActiveSession(new SpeechInputError('The speech helper exited before completing recognition.', 'audio_failed'))
            }
          },
        }
        try {
          runner = new HelperRunner(helperPath, locale, this.env, this.spawnProcess, callbacks)
          if (!settled) this.startingRunner = runner
        } catch (error) {
          fail(error)
        }
      })
      if (generation !== this.generation || this.disposed) {
        session.dispose()
        throw new SpeechInputError('Voice input was cancelled.', 'cancelled')
      }
      this.session = session
      return this.snapshot()
    } catch (error) {
      const failure = error instanceof SpeechInputError ? error : normalizeSpeechError(undefined, error instanceof Error ? error.message : undefined)
      if (generation === this.generation && !this.disposed) this.fail(failure)
      throw failure
    }
  }

  async stop(): Promise<VoiceInputResult> {
    const session = this.session
    if (!session?.startedAt || this.state.status !== 'recording') {
      throw new Error('No recording is active.')
    }
    this.setState({ status: 'transcribing', locale: this.locale, elapsedMs: this.state.elapsedMs })
    try {
      const result = await session.stop()
      if (this.session !== session || this.disposed) throw new SpeechInputError('Voice input was cancelled.', 'cancelled')
      this.finishSuccess(result)
      return result
    } catch (error) {
      if (this.session !== session || this.disposed) throw new SpeechInputError('Voice input was cancelled.', 'cancelled')
      const failure = error instanceof SpeechInputError ? error : normalizeSpeechError(undefined, error instanceof Error ? error.message : undefined)
      this.fail(failure)
      throw failure
    }
  }

  async cancel(): Promise<void> {
    ++this.generation
    const session = this.session
    this.startingRunner?.cancel()
    this.startingRunner?.dispose()
    this.startingRunner = undefined
    if (!session) {
      this.setState({ status: 'idle', locale: this.locale, elapsedMs: 0 })
      return
    }
    this.session = undefined
    session.dispose()
    this.setState({ status: 'idle', locale: this.locale, elapsedMs: 0 })
  }

  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    ++this.generation
    this.startingRunner?.dispose()
    this.startingRunner = undefined
    this.session?.dispose()
    this.session = undefined
    this.state = { status: 'idle', locale: this.locale, elapsedMs: 0 }
    this.emit()
    this.listeners.clear()
  }

  private async startFake(locale: VoiceInputLocale): Promise<VoiceInputState> {
    const generation = this.generation
    const root = this.options.tempRoot ?? tmpdir()
    const audioDirectory = mkdtempSync(path.join(root, 'astra-speech-'))
    try {
      writeFileSync(path.join(audioDirectory, 'recording.wav'), 'ASTRA_FAKE_AUDIO')
    } catch (error) {
      rmSync(audioDirectory, { recursive: true, force: true })
      throw error
    }
    const simulatedError = this.env.ASTRA_DESKTOP_FAKE_SPEECH_ERROR
    let progressTimer: ReturnType<typeof setInterval> | undefined
    const dispose = (): void => {
      if (progressTimer) clearInterval(progressTimer)
      progressTimer = undefined
      rmSync(audioDirectory, { recursive: true, force: true })
    }
    const stop = async (): Promise<VoiceInputResult> => {
      await wait(40)
      if (simulatedError === 'empty_transcript' || simulatedError === 'audio_failed') throw normalizeSpeechError(simulatedError)
      return { text: FAKE_SPEECH_TRANSCRIPT, durationMs: 4_321 }
    }
    const session: ActiveSession = {
      stop,
      dispose,
    }
    await wait(25)
    if (generation !== this.generation || this.disposed) {
      dispose()
      throw new SpeechInputError('Voice input was cancelled.', 'cancelled')
    }
    if (simulatedError && simulatedError !== 'empty_transcript' && simulatedError !== 'audio_failed') {
      dispose()
      throw normalizeSpeechError(simulatedError)
    }
    session.startedAt = Date.now()
    progressTimer = setInterval(() => {
      if (session.startedAt) this.setState({ status: 'recording', locale, elapsedMs: Date.now() - session.startedAt })
    }, 250)
    session.progressTimer = progressTimer
    this.session = session
    this.setState({ status: 'recording', locale, elapsedMs: 0 })
    return this.snapshot()
  }

  private finishSuccess(_result: VoiceInputResult): void {
    const session = this.session
    this.session = undefined
    session?.dispose()
    this.setState({ status: 'idle', locale: this.locale, elapsedMs: 0 })
  }

  private fail(error: SpeechInputError): void {
    const session = this.session
    this.session = undefined
    session?.dispose()
    this.setState({ status: 'error', locale: this.locale, elapsedMs: this.state.elapsedMs, error: error.message, code: error.code })
  }

  private setState(state: VoiceInputState): void {
    this.state = state
    this.emit()
  }

  private emit(): void {
    const snapshot = this.snapshot()
    for (const listener of this.listeners) {
      try { listener(snapshot) } catch { /* A renderer listener must not break cleanup. */ }
    }
  }
}

export async function openVoicePrivacySettings(
  section: 'microphone' | 'speech',
  opener?: (url: string) => Promise<void>,
): Promise<void> {
  const open = opener ?? (async (url: string) => {
    const { shell } = await import('electron')
    await shell.openExternal(url)
  })
  await open(section === 'microphone'
    ? 'x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone'
    : 'x-apple.systempreferences:com.apple.preference.security?Privacy_SpeechRecognition')
}
