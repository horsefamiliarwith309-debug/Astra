import { chmod, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { findExecutable, isProfileLoginError, loginMoi, moiDeploymentUrl, readAuth, readModels, refreshCredentials, requireMoiCliSupport, requireSupportedVersion, startThreadWithAuthRecovery } from '../src/main/cli'

const profileError = "profile 'moi-environment-ext_account' is not logged in"

describe('CLI compatibility', () => {
  it.each(['astra 0.2.15', 'astra 0.2.16', 'astra 0.3.0'])('accepts %s', (output) => {
    expect(requireSupportedVersion(output)).toBe(output.slice(6))
  })

  it.each(['astra 0.1.99', 'astra 0.2.4', 'unknown version'])('provides installation guidance for %s', (output) => {
    expect(() => requireSupportedVersion(output)).toThrow(/0\.2\.15.*ASTRA_DESKTOP_BIN/)
  })

  it('reports an invalid configured executable instead of silently falling back to PATH', async () => {
    vi.stubEnv('ASTRA_DESKTOP_BIN', '/dev/null/not-an-astra-executable')
    try {
      await expect(findExecutable()).rejects.toThrow('ASTRA_DESKTOP_BIN 指向的 Astra CLI 不可执行')
    } finally {
      vi.unstubAllEnvs()
    }
  })

  it('filters inactive models out of the desktop picker', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'astra-model-catalog-'))
    const executable = path.join(root, 'catalog.mjs')
    try {
      await writeFile(executable, `#!/usr/bin/env node\nconsole.log(JSON.stringify({ items: [${JSON.stringify({ name: 'active-model', is_active: true })}, ${JSON.stringify({ name: 'inactive-model', is_active: false })}] }))`, { mode: 0o700 })
      await chmod(executable, 0o700)
      await expect(readModels(executable)).resolves.toMatchObject([{ name: 'active-model', active: true }])
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  it.each([true, false])('checks MOI generation support without starting a task (supported=%s)', async (supported) => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'astra-cli-capability-'))
    const executable = path.join(root, 'astra.mjs')
    try {
      const args = ['--expected-auth-generation', '00000000-0000-0000-0000-000000000000', '--help']
      await writeFile(executable, `#!${process.execPath}\n
        if (JSON.stringify(process.argv.slice(2)) !== ${JSON.stringify(JSON.stringify(args))}) process.exit(20)
        ${supported ? 'process.exit(0)' : "console.error('unexpected argument --expected-auth-generation'); process.exit(2)"}
      `, { mode: 0o700 })
      if (supported) await expect(requireMoiCliSupport(executable)).resolves.toBeUndefined()
      else await expect(requireMoiCliSupport(executable)).rejects.toThrow(/升级.*配套 CLI.*共用 astra login/)
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })
})

describe('startThreadWithAuthRecovery', () => {
  it('waits for credential refresh and retries a rejected thread start once', async () => {
    const request = vi.fn()
      .mockRejectedValueOnce(new Error(profileError))
      .mockResolvedValueOnce({ thread: { id: 'thread-recovered' } })
    const refresh = vi.fn().mockResolvedValue(undefined)

    await expect(startThreadWithAuthRecovery({ request }, refresh)).resolves.toEqual({
      thread: { id: 'thread-recovered' },
    })
    expect(refresh).toHaveBeenCalledTimes(1)
    expect(request).toHaveBeenCalledTimes(2)
    expect(request).toHaveBeenNthCalledWith(1, 'thread/start', {})
    expect(request).toHaveBeenNthCalledWith(2, 'thread/start', {})
  })

  it('does not retry thread creation when credential recovery fails', async () => {
    const request = vi.fn().mockRejectedValue(new Error(profileError))
    const refresh = vi.fn().mockRejectedValue(new Error('previous token rotation was interrupted; run astra login'))

    await expect(startThreadWithAuthRecovery({ request }, refresh)).rejects.toThrow('run astra login')
    expect(refresh).toHaveBeenCalledTimes(1)
    expect(request).toHaveBeenCalledTimes(1)
  })

  it('does not refresh or retry for unrelated thread start failures', async () => {
    const request = vi.fn().mockRejectedValue(new Error('service unavailable'))
    const refresh = vi.fn()

    await expect(startThreadWithAuthRecovery({ request }, refresh)).rejects.toThrow('service unavailable')
    expect(refresh).not.toHaveBeenCalled()
    expect(request).toHaveBeenCalledTimes(1)
  })

  it('matches only the CLI pre-admission profile login failure', () => {
    expect(isProfileLoginError(new Error(profileError))).toBe(true)
    expect(isProfileLoginError(new Error('MOI session is logged out; run astra login'))).toBe(false)
    expect(isProfileLoginError(new Error('profile has no server-issued account_id'))).toBe(false)
  })
})

describe('MOI CLI contract', () => {
  const publishedSession = {
    version: 1, state: 'signed_in', environment: 'deployment',
    astra_url: 'https://astra.example.test', subject: 'account', generation: 'login-1',
  }

  async function cliFixture(contents: string, verify: (executable: string) => Promise<void>) {
    const root = await mkdtemp(path.join(os.tmpdir(), 'astra-desktop-auth-'))
    const executable = path.join(root, 'astra')
    try {
      await writeFile(executable, `#!${process.execPath}\nif (process.argv.includes('--help')) process.exit(0)\n${contents}\n`, { mode: 0o700 })
      await verify(executable)
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  }

  it.each(['signed_in', 'refresh_in_progress', 'reauthentication_required'] as const)(
    'reads %s with the published identity', async (state) => {
      const output = { ...publishedSession, state }
      await cliFixture(`
        if (process.argv.slice(2).join(' ') !== 'auth status --json') process.exit(20)
        console.log(${JSON.stringify(JSON.stringify(output))})
      `, async (exe) => {
        await expect(readAuth(exe)).resolves.toEqual({
          state,
          session: { environment: 'deployment', astraUrl: 'https://astra.example.test', subject: 'account', generation: 'login-1' },
        })
      })
    },
  )

  it('reports a failed status read without inferring sign-in from text', async () => {
    await cliFixture("console.error('credential store unreadable'); process.exit(7)", async (exe) => {
      await expect(readAuth(exe)).rejects.toThrow('读取 astra auth status --json 失败（7）。credential store unreadable')
    })
  })

  it('pins the credential refresh process to the captured generation', async () => {
    const session = {
      astraUrl: publishedSession.astra_url, environment: publishedSession.environment,
      subject: publishedSession.subject, generation: publishedSession.generation,
    }
    const args = ['--api-url', session.astraUrl, '--expected-auth-generation', session.generation, 'refresh']
    await cliFixture(`
      if (JSON.stringify(process.argv.slice(2)) !== ${JSON.stringify(JSON.stringify(args))}) process.exit(20)
      console.error('MOI account or environment changed; restart Astra')
      process.exit(1)
    `, async (exe) => {
      await expect(refreshCredentials(exe, path.dirname(exe), session)).rejects.toMatchObject({
        message: 'MOI account or environment changed; restart Astra',
        cause: { code: 1, stderr: 'MOI account or environment changed; restart Astra\n' },
      })
    })
  })

  it.each(['', '/astra', '/gateway/astra/'])('preserves deployment prefix %s during UC discovery and CLI login', async (prefix) => {
    const server = createServer()
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    const deployment = moiDeploymentUrl(`http://127.0.0.1:${(server.address() as AddressInfo).port}${prefix}`)
    const expectedPath = `${prefix.replace(/\/$/, '')}/auth/methods`
    let discovery: unknown = {}
    server.on('request', (req, res) => {
      if (req.url !== expectedPath) {
        res.writeHead(404).end()
        return
      }
      res.setHeader('content-type', 'application/json')
      res.end(JSON.stringify(discovery))
    })
    try {
      await cliFixture(`
        if (JSON.stringify(process.argv.slice(2)) !== ${JSON.stringify(JSON.stringify(['--api-url', deployment, 'login']))}) process.exit(20)
        if (process.stdin.isTTY) process.exit(21)
        process.stdin.resume()
        process.stdin.once('end', () => {
          console.error('Open https://uc.example.test/auth?state=private-state&nonce=private-nonce')
          console.error('UC authorization denied')
          process.exit(9)
        })
      `, async (exe) => {
        await expect(loginMoi(exe, deployment)).rejects.toThrow('部署没有声明有效的 MOI / UC 登录方式')
        discovery = { uc: { issuer: 'https://uc.example.test', client_id: 'astra-cli', moi_api_url: 'https://moi.example.test', scope: 'openid', resource: 'astra-api' } }
        await expect(loginMoi(exe, deployment)).rejects.toThrow(
          /^astra login 失败（9）。Open \[授权链接已隐藏\]\nUC authorization denied$/,
        )
      })
    } finally {
      await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()))
    }
  })
})
