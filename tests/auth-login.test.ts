import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import type { ChildProcess } from 'node:child_process'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { AuthInfo } from '../src/shared/types'
import { AstraLoginFlow } from '../src/main/auth-login'

class FakeLoginChild extends EventEmitter {
  stderr = new PassThrough()
  exitCode: number | null = null
  killed = false

  kill(): boolean {
    this.killed = true
    return true
  }
}

function status(signedIn: boolean): AuthInfo {
  return {
    signedIn,
    summary: signedIn ? 'Signed in to MOI.' : 'Not signed in to MOI.',
    loginState: 'idle',
  }
}

const flows: AstraLoginFlow[] = []

afterEach(() => {
  for (const flow of flows.splice(0)) flow.stop()
})

describe('AstraLoginFlow', () => {
  it('starts one CLI login and automatically connects after authorization', async () => {
    let signedIn = false
    const child = new FakeLoginChild()
    const launcher = vi.fn(() => {
      queueMicrotask(() => child.emit('spawn'))
      return child as unknown as ChildProcess
    })
    const onChange = vi.fn()
    const flow = new AstraLoginFlow({
      readStatus: async () => status(signedIn),
      onChange,
      launcher,
      pollIntervalMs: 5,
    })
    flows.push(flow)

    await Promise.all([flow.start('/test/astra'), flow.start('/test/astra')])
    expect(launcher).toHaveBeenCalledTimes(1)
    expect(launcher).toHaveBeenCalledWith('/test/astra')
    expect(flow.pending).toBe(true)
    expect(onChange).toHaveBeenLastCalledWith({
      signedIn: false,
      summary: '请在浏览器中完成 Astra 授权，桌面会自动连接。',
      loginState: 'waiting',
    })

    signedIn = true
    await vi.waitFor(() => expect(onChange).toHaveBeenLastCalledWith({
      signedIn: true,
      summary: 'Signed in to MOI.',
      loginState: 'idle',
    }))
    expect(flow.pending).toBe(false)
  })

  it('does not open another login when the CLI is already authenticated', async () => {
    const launcher = vi.fn()
    const onChange = vi.fn()
    const flow = new AstraLoginFlow({ readStatus: async () => status(true), onChange, launcher })
    flows.push(flow)

    await flow.start('/test/astra')
    expect(launcher).not.toHaveBeenCalled()
    expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({ signedIn: true, loginState: 'idle' }))
  })

  it('surfaces a CLI failure and allows a later retry', async () => {
    const child = new FakeLoginChild()
    const onChange = vi.fn()
    const flow = new AstraLoginFlow({
      readStatus: async () => status(false),
      onChange,
      launcher: () => {
        queueMicrotask(() => child.emit('spawn'))
        return child as unknown as ChildProcess
      },
      pollIntervalMs: 1_000,
    })
    flows.push(flow)

    await flow.start('/test/astra')
    child.stderr.write('Could not open the authorization browser.\n')
    child.exitCode = 1
    child.emit('exit', 1)

    await vi.waitFor(() => expect(onChange).toHaveBeenLastCalledWith({
      signedIn: false,
      summary: 'Astra 登录未完成：Could not open the authorization browser.',
      loginState: 'error',
    }))
    expect(flow.pending).toBe(false)
  })

  it('stops polling and restores a retryable error after a timeout', async () => {
    const child = new FakeLoginChild()
    const onChange = vi.fn()
    const flow = new AstraLoginFlow({
      readStatus: async () => status(false),
      onChange,
      launcher: () => {
        queueMicrotask(() => child.emit('spawn'))
        return child as unknown as ChildProcess
      },
      pollIntervalMs: 1_000,
      timeoutMs: 10,
    })
    flows.push(flow)

    await flow.start('/test/astra')
    await vi.waitFor(() => expect(onChange).toHaveBeenLastCalledWith(expect.objectContaining({
      signedIn: false,
      loginState: 'error',
    })))
    expect(onChange.mock.calls.at(-1)?.[0].summary).toContain('登录等待超时')
    expect(child.killed).toBe(true)
    expect(flow.pending).toBe(false)
  })
})
