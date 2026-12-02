import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import electron from 'electron'

const repo = fileURLToPath(new URL('..', import.meta.url))
const root = await mkdtemp(path.join(os.tmpdir(), 'astra-work-cdp-'))
const evidence = process.env.QA_EVIDENCE
const userData = path.join(root, 'user')
const workspace = path.join(root, 'project')
const moiState = path.join(root, 'moi-status.json')
let ucDeclared = false
const server = createServer((req, res) => {
  if (req.url !== '/auth/methods') return res.writeHead(404).end()
  const uc = { issuer: 'https://uc.example.test', client_id: 'astra-cli', moi_api_url: 'https://moi.example.test', scope: 'openid', resource: 'astra-api' }
  res.setHeader('content-type', 'application/json')
  res.end(JSON.stringify(ucDeclared ? { uc } : { methods: ['password'] }))
})
server.listen(0, '127.0.0.1')
await once(server, 'listening')
const deployment = `http://127.0.0.1:${server.address().port}`
await Promise.all([mkdir(userData), mkdir(workspace), evidence && mkdir(evidence, { recursive: true })])
await writeFile(path.join(userData, 'workspace.json'), JSON.stringify({
  workspaces: [{ id: 'local-project', path: workspace, name: 'Local project', available: true }],
  conversations: [], works: [], restrictWorkspaces: false, fileAccessGuideCompleted: true,
  settings: { model: 'test-model', permissionMode: 'prompt', activeWorkspaceId: 'local-project', activeConversationId: null },
}))
await writeFile(moiState, JSON.stringify({ version: 1, state: 'not_configured', delay: 1200 }))
let child
let socket
let processOutput = ''
let nextId = 1
const pending = new Map()
const errors = []

function send(method, params = {}) {
  const id = nextId++
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject })
    socket.send(JSON.stringify({ id, method, params }))
  })
}

async function evaluate(expression) {
  const result = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })
  if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description || result.exceptionDetails.text)
  return result.result.value
}

async function waitFor(expression, timeout = 20_000, label = expression) {
  const deadline = Date.now() + timeout
  while (Date.now() < deadline) {
    if (await evaluate(expression)) return
    await delay(150)
  }
  throw new Error(`Timed out waiting for ${label}`)
}

async function launch() {
  const probe = createServer()
  probe.listen(0, '127.0.0.1')
  await once(probe, 'listening')
  const port = probe.address().port
  await new Promise((resolve) => probe.close(resolve))
  child = spawn(electron, ['.', `--remote-debugging-port=${port}`, `--user-data-dir=${userData}`], {
    cwd: repo,
    detached: true,
    env: {
      ...process.env,
      ASTRA_DESKTOP_BIN: path.join(repo, 'tests', 'fixtures', 'fake-astra.mjs'),
      ASTRA_LOCAL_STATE_ROOT: path.join(root, 'astra-state'),
      MOI_AUTH_DIR: path.join(root, 'moi-credentials'),
      ASTRA_FAKE_MOI_STATE: moiState,
      ASTRA_FAKE_TURN_DELAY_MS: '3000',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  for (const stream of [child.stdout, child.stderr]) {
    stream.on('data', (chunk) => { processOutput = `${processOutput}${chunk}`.slice(-16_000) })
  }
  let target
  for (let attempt = 0; attempt < 150 && !target; attempt += 1) {
    try {
      const response = await fetch(`http://127.0.0.1:${port}/json/list`)
      target = (await response.json()).find((item) => item.type === 'page' && item.title === 'Astra Desktop')
    } catch {
      if (child.exitCode !== null) throw new Error(`Desktop exited during launch.\n${processOutput}`)
    }
    if (!target) await delay(200)
  }
  assert(target, `Desktop renderer was unavailable.\n${processOutput}`)
  socket = new WebSocket(target.webSocketDebuggerUrl)
  await new Promise((resolve, reject) => {
    socket.addEventListener('open', resolve, { once: true })
    socket.addEventListener('error', reject, { once: true })
  })
  socket.addEventListener('message', (event) => {
    const frame = JSON.parse(String(event.data))
    const request = pending.get(frame.id)
    if (request) {
      pending.delete(frame.id)
      if (frame.error) request.reject(new Error(JSON.stringify(frame.error)))
      else request.resolve(frame.result)
    }
    if (frame.method === 'Runtime.exceptionThrown' || (frame.method === 'Runtime.consoleAPICalled' && frame.params.type === 'error')) {
      errors.push(frame.params)
    }
  })
  await send('Runtime.enable')
  await send('Page.enable')
  await send('Page.bringToFront')
  await waitFor('Boolean(document.querySelector(".desktop-shell"))')
}

async function stop() {
  socket?.close()
  socket = undefined
  if (child && child.exitCode === null && child.signalCode === null) {
    const done = once(child, 'exit')
    process.kill(-child.pid, 'SIGTERM')
    await Promise.race([done, delay(3_000)])
    if (child.exitCode === null && child.signalCode === null) {
      process.kill(-child.pid, 'SIGKILL')
      await done
    }
  }
  child = undefined
}

async function screenshot(name, width = 1440, height = 900) {
  await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false })
  await delay(250)
  const overflow = await evaluate('document.body.scrollWidth - window.innerWidth')
  assert(overflow <= 1, `Unexpected horizontal overflow at ${width}: ${overflow}`)
  if (evidence) {
    const result = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false })
    await writeFile(path.join(evidence, `${name}.png`), Buffer.from(result.data, 'base64'))
  }
}

async function setValue(selector, value) {
  await evaluate(`(() => {
    const input = document.querySelector(${JSON.stringify(selector)});
    if (!input) throw new Error('Input not found: ' + ${JSON.stringify(selector)});
    const prototype = input.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(prototype, 'value').set.call(input, ${JSON.stringify(value)});
    input.dispatchEvent(new Event('input', { bubbles: true }));
  })()`)
}

async function clickButton(label, rootSelector) {
  await evaluate(`(() => {
    const root = ${rootSelector ? `document.querySelector(${JSON.stringify(rootSelector)})` : 'document'};
    const button = [...root.querySelectorAll('button')].find((item) => item.textContent.replace(/\\s+/g, '') === ${JSON.stringify(label.replace(/\s+/g, ''))} && item.getBoundingClientRect().width > 0);
    if (!button || button.disabled) throw new Error('Button not available: ' + ${JSON.stringify(label)});
    button.click();
  })()`)
}

const statusIs = (state) => `window.astraDesktop.getSnapshot().then((value) => value.auth.state === ${JSON.stringify(state)})`
const updateMoi = async (patch) => writeFile(moiState, JSON.stringify({ ...JSON.parse(await readFile(moiState)), ...patch }))
try {
  await launch()
  await waitFor(statusIs('not_configured'))
  await clickButton('登录 MOI', '.connection-alert')
  await waitFor('Boolean(document.querySelector("#moi-deployment"))')
  await setValue('#moi-deployment', deployment)
  await screenshot('moi-login-390', 390, 844)
  await screenshot('moi-login-1440')
  await clickButton('登录 MOI', '.ant-modal')
  await waitFor('document.querySelector(".ant-modal")?.textContent.includes("部署没有声明")')
  assert.equal(JSON.parse(await readFile(moiState)).state, 'not_configured')
  ucDeclared = true
  await evaluate('document.querySelector("#moi-deployment").focus()')
  await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 })
  await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 })
  await waitFor(statusIs('authorizing'))
  await waitFor('document.querySelector(".ant-modal")?.textContent.includes("请在浏览器中完成登录")')
  await waitFor(statusIs('signed_in'))
  await waitFor('window.astraDesktop.getSnapshot().then((value) => value.models.length > 0)')
  await waitFor('!document.querySelector(".ant-modal")')

  const signedIn = await evaluate('window.astraDesktop.getSnapshot()')

  await evaluate('window.astraDesktop.sendMessage("一个旧账号任务")')
  const busyResult = await evaluate(`window.astraDesktop.loginMoi(${JSON.stringify(deployment)}).then(() => "", (error) => error.message)`)
  assert.match(busyResult, /等待本机任务/)
  await waitFor('window.astraDesktop.getSnapshot().then((value) => value.runningConversationIds.length === 0)')
  await updateMoi({ deny: true })
  const denied = await evaluate(`(async () => {
    for (let attempt = 0; attempt < 30; attempt += 1) {
      try {
        return await window.astraDesktop.loginMoi(${JSON.stringify(deployment)})
      } catch (error) {
        if (!error.message.includes("等待本机任务")) throw error
        await new Promise((resolve) => setTimeout(resolve, 100))
      }
    }
    throw new Error("Old account turn did not settle")
  })()`)
  assert.match(denied.operationError, /UC authorization denied/)
  assert.doesNotMatch(denied.operationError, /fake-private-challenge/)
  assert.equal(denied.session.generation, signedIn.auth.session.generation)

  await updateMoi({ deny: false, nextSubject: 'account-b', revokeError: true })
  await evaluate(`window.astraDesktop.loginMoi(${JSON.stringify(deployment)})`)
  await waitFor('window.astraDesktop.getSnapshot().then((value) => value.auth.session?.subject === "account-b")')
  const switched = await evaluate('window.astraDesktop.getSnapshot()')
  assert.equal(switched.conversations.length, 0)
  const stale = await evaluate(`window.astraDesktop.startWork({ goal: "stale intent", doneWhen: [] }, ${signedIn.authRevision}).then(() => "", (error) => error.message)`)
  assert.match(stale, /会话已变更/)

  await stop()
  await launch()
  await waitFor('window.astraDesktop.getSnapshot().then((value) => value.auth.session?.subject === "account-b")')
  await evaluate('document.querySelector("button[aria-label=\'MOI 账号菜单\']").click()')
  await waitFor('[...document.querySelectorAll("[role=menuitem]")].some((item) => item.textContent.includes("退出本机 MOI 登录"))')
  await evaluate('[...document.querySelectorAll("[role=menuitem]")].find((item) => item.textContent.includes("退出本机 MOI 登录")).click()')
  await waitFor('document.querySelector(".ant-modal")?.textContent.includes("本机 Astra CLI")')
  await clickButton('退出本机登录', '.ant-modal')
  await waitFor(statusIs('signed_out'))
  await waitFor('document.querySelector(".connection-alert")?.textContent.includes("UC revocation unavailable")')
  assert.doesNotMatch(processOutput, /fake-private-challenge/)
  assert.deepEqual(errors, [])
  console.log('Verified MOI login UI, restart, account isolation, and local logout against CLI fixtures.')
} finally {
  await stop()
  await new Promise((resolve) => server.close(resolve))
  await rm(root, { recursive: true, force: true })
}
