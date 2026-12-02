import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import type { AuthInfo, ModelInfo, MoiSession } from '@shared/types'

const execute = promisify(execFile)

export interface CliResult {
  stdout: string
  stderr: string
}

interface ThreadProcess {
  request(method: string, params: Record<string, unknown>): Promise<Record<string, unknown>>
}

export function runCli(executable: string, args: string[], cwd?: string, timeout = 15_000): Promise<CliResult> {
  const pending = execute(executable, args, { cwd, timeout, maxBuffer: 4 * 1024 * 1024 })
  pending.child.stdin?.end()
  return pending
}

export function cliError(error: unknown): Error {
  const stderr = typeof error === 'object' && error !== null && 'stderr' in error
    ? String((error as { stderr: unknown }).stderr)
    : ''
  const message = stderr.trim() || (error instanceof Error ? error.message : 'Astra command failed.')
  return new Error(message, { cause: error })
}

export function isProfileLoginError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error)
  return /profile '[^']+' is not logged in/i.test(message)
}

export function moiCliArgs(session?: Pick<MoiSession, 'astraUrl' | 'generation'>): string[] {
  return session ? ['--api-url', session.astraUrl, '--expected-auth-generation', session.generation] : []
}

export async function refreshCredentials(executable: string, cwd: string, session?: MoiSession): Promise<void> {
  try {
    await runCli(executable, [...moiCliArgs(session), 'refresh'], cwd, 35_000)
  } catch (error) {
    throw cliError(error)
  }
}

export async function startThreadWithAuthRecovery(
  current: ThreadProcess,
  refresh: () => Promise<void>,
): Promise<Record<string, unknown>> {
  try {
    return await current.request('thread/start', {})
  } catch (error) {
    if (!isProfileLoginError(error)) throw error
    // This error occurs before remote thread creation when a native token
    // rotation is pending. The refresh command waits for that rotation.
    await refresh()
    return current.request('thread/start', {})
  }
}

function authCommandError(operation: string, error: unknown): Error {
  const failure = error as NodeJS.ErrnoException & { stderr?: string; signal?: string }
  // Login prints the authorization URL on stderr. Retain CLI diagnostics without
  // exposing the OAuth URL, credentials, or the captured process output in IPC.
  const detail = (failure.stderr?.trim() || failure.message)
    .replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, '')
    .replace(/https?:\/\/[^\s"'<>]+[?#][^\s"'<>]*/gi, '[授权链接已隐藏]')
    .replace(/\bBearer\s+[^\s"',;]+/gi, 'Bearer [已隐藏]')
    .replace(/\b(access_token|refresh_token|id_token|client_secret|code_verifier)"?\s*[:=]\s*"?[^\s"',;]+/gi, '$1=[已隐藏]')
    .trim()
  const status = failure.code ?? failure.signal
  return new Error(`${operation}${status === undefined ? '' : `（${status}）`}${detail ? `。${detail}` : ''}`, { cause: error })
}

export function moiDeploymentUrl(value: string): string {
  let url: URL
  try {
    url = new URL(value.trim())
  } catch (error) {
    throw new Error('请输入完整的 Astra 部署地址，例如 https://astra.example.com。', { cause: error })
  }
  if (url.username || url.password || url.search || url.hash) {
    throw new Error('Astra 部署地址必须只包含协议、主机、端口及部署路径。')
  }
  const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && loopback)) {
    throw new Error('Astra 部署地址须使用 HTTPS，本机回环地址可以使用 HTTP。')
  }
  return url.href.replace(/\/+$/, '')
}

export async function readAuth(executable: string): Promise<AuthInfo> {
  const { stdout } = await runCli(executable, ['auth', 'status', '--json'])
    .catch((error) => { throw authCommandError('读取 astra auth status --json 失败', error) })
  try {
    const status = JSON.parse(stdout)
    if (status?.version !== 1) throw new Error('身份状态版本不受支持。')
    const state = status.state
    if (state === 'signed_out' || state === 'not_configured') return { state }
    if (state !== 'signed_in' && state !== 'refresh_in_progress' && state !== 'reauthentication_required') {
      throw new Error('身份状态字段不受支持。')
    }
    const { environment, astra_url: astraUrl, subject, generation } = status
    if (![environment, astraUrl, subject, generation].every((value) => typeof value === 'string' && value.trim())) {
      throw new Error('部署、账号或会话代际字段缺失。')
    }
    return { state, session: { environment, astraUrl: moiDeploymentUrl(astraUrl), subject, generation } }
  } catch (error) {
    // JSON parser diagnostics can echo invalid input, so keep the cause inside main.
    const detail = error instanceof SyntaxError ? '响应不是有效的 JSON。' : error instanceof Error ? error.message : String(error)
    throw new Error(`astra auth status --json 返回了无效的身份状态。${detail}`, { cause: error })
  }
}

export async function loginMoi(executable: string, deployment: string): Promise<void> {
  const endpoint = new URL('auth/methods', deployment).href
  try {
    const response = await fetch(endpoint, { redirect: 'error', signal: AbortSignal.timeout(10_000) })
    if (!response.ok) throw new Error(`HTTP ${response.status} ${response.statusText}`)
    const { uc } = await response.json()
    if (!uc || !['issuer', 'client_id', 'moi_api_url', 'scope', 'resource'].every((field) =>
      typeof uc[field] === 'string' && uc[field].trim())) {
      throw new Error('部署没有声明有效的 MOI / UC 登录方式。')
    }
  } catch (error) {
    const detail = error instanceof SyntaxError ? '响应不是有效的 JSON。'
      : error instanceof Error && error.cause instanceof Error ? `${error.message}（${error.cause.message}）`
        : error instanceof Error ? error.message : String(error)
    throw new Error(`读取 ${endpoint} 失败。${detail}`, { cause: error })
  }
  await runCli(executable, ['--api-url', deployment, 'login'], undefined, 0)
    .catch((error) => { throw authCommandError('astra login 失败', error) })
}

export async function logoutMoi(executable: string): Promise<void> {
  await runCli(executable, ['logout'])
    .catch((error) => { throw authCommandError('astra logout 失败', error) })
}

export async function readModels(executable: string, deployment?: string): Promise<ModelInfo[]> {
  const args = ['model', 'list']
  if (deployment) args.unshift('--api-url', deployment)
  const { stdout } = await runCli(executable, args)
  const catalog = JSON.parse(stdout) as {
    items?: Array<{
      name: string
      description?: string
      context_window?: number
      max_completion_tokens?: number
      supported_reasoning_efforts?: string[]
      supportedReasoningEfforts?: string[]
      reasoning_efforts?: string[]
      thinking_capability?: { supported_efforts?: string[]; supportedReasoningEfforts?: string[] } | null
      is_active?: boolean
    }>
  }
  return (catalog.items || []).map((item) => {
    const capability = item.thinking_capability || {}
    const efforts = item.supported_reasoning_efforts
      || item.supportedReasoningEfforts
      || item.reasoning_efforts
      || capability.supported_efforts
      || capability.supportedReasoningEfforts
      || []
    return {
      name: item.name,
      description: item.description || '',
      contextWindow: item.context_window || 0,
      maxCompletionTokens: item.max_completion_tokens || 0,
      reasoningEfforts: [...new Set(efforts.filter((effort): effort is string => typeof effort === 'string' && Boolean(effort)))],
      active: item.is_active !== false,
    }
  })
}
