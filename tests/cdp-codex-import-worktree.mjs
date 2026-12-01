import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import electron from 'electron'
import { openAppNavigation } from './cdp-navigation.mjs'

const root = fileURLToPath(new URL('..', import.meta.url))
const temporary = await mkdtemp(path.join(os.tmpdir(), 'astra-codex-import-worktree-ui-'))
const userData = path.join(temporary, 'user-data')
const localState = path.join(temporary, 'local-state')
const evidence = path.join(root, 'test-evidence')
await mkdir(localState, { recursive: true })
await mkdir(evidence, { recursive: true })

const portServer = createServer()
portServer.listen(0, '127.0.0.1')
await once(portServer, 'listening')
const address = portServer.address()
assert(address && typeof address === 'object')
const port = address.port
await new Promise((resolve) => portServer.close(resolve))

const child = spawn(electron, ['.', `--remote-debugging-port=${port}`, `--user-data-dir=${userData}`], {
  cwd: root,
  env: {
    ...process.env,
    ASTRA_DESKTOP_BIN: path.join(root, 'tests', 'fixtures', 'fake-astra.mjs'),
    ASTRA_LOCAL_STATE_ROOT: localState,
  },
  stdio: ['ignore', 'pipe', 'pipe'],
})
let processOutput = ''
child.stdout.on('data', (chunk) => { processOutput = `${processOutput}${chunk}`.slice(-12_000) })
child.stderr.on('data', (chunk) => { processOutput = `${processOutput}${chunk}`.slice(-12_000) })

let socket
try {
  let target
  for (let attempt = 0; attempt < 150 && !target; attempt += 1) {
    try {
      const targets = await fetch(`http://127.0.0.1:${port}/json/list`).then((response) => response.json())
      target = targets.find((item) => item.type === 'page' && item.title === 'Astra Desktop')
    } catch {
      // Electron may still be starting.
    }
    if (!target) await new Promise((resolve) => setTimeout(resolve, 200))
  }
  assert(target, `Astra Desktop did not start.\n${processOutput}`)
  socket = new WebSocket(target.webSocketDebuggerUrl)
  await new Promise((resolve, reject) => {
    socket.addEventListener('open', resolve, { once: true })
    socket.addEventListener('error', reject, { once: true })
  })
  let nextId = 1
  const pending = new Map()
  const errors = []
  socket.addEventListener('message', (event) => {
    const frame = JSON.parse(String(event.data))
    if (frame.id && pending.has(frame.id)) {
      const { resolve, reject } = pending.get(frame.id)
      pending.delete(frame.id)
      frame.error ? reject(new Error(JSON.stringify(frame.error))) : resolve(frame.result)
    }
    if (frame.method === 'Runtime.exceptionThrown') errors.push(frame.params)
    if (frame.method === 'Runtime.consoleAPICalled' && frame.params.type === 'error') errors.push(frame.params)
  })
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    const id = nextId++
    pending.set(id, { resolve, reject })
    socket.send(JSON.stringify({ id, method, params }))
  })
  const evaluate = async (expression) => {
    const result = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })
    if (result.exceptionDetails) throw new Error(JSON.stringify(result.exceptionDetails))
    return result.result.value
  }
  const waitFor = async (expression, timeout = 30_000) => {
    const deadline = Date.now() + timeout
    while (Date.now() < deadline) {
      if (await evaluate(`Boolean(${expression})`)) return
      await new Promise((resolve) => setTimeout(resolve, 200))
    }
    throw new Error(`Timed out waiting for ${expression}`)
  }
  const screenshot = async (name, width, height) => {
    await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false })
    await new Promise((resolve) => setTimeout(resolve, 300))
    const result = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false })
    await writeFile(path.join(evidence, `${name}.png`), Buffer.from(result.data, 'base64'))
  }
  const press = async (key, code, keyCode) => {
    await send('Input.dispatchKeyEvent', { type: 'keyDown', key, code, windowsVirtualKeyCode: keyCode, nativeVirtualKeyCode: keyCode, ...(key === ' ' ? { text: ' ' } : {}) })
    await send('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode: keyCode, nativeVirtualKeyCode: keyCode })
  }
  const clickText = (selector, label) => evaluate(`(() => {
    const item = [...document.querySelectorAll(${JSON.stringify(selector)})].find((element) => element.getClientRects().length && element.textContent.replace(/\\s+/g, '').includes(${JSON.stringify(label)}.replace(/\\s+/g, '')));
    if (!item) throw new Error('Missing mode: ' + ${JSON.stringify(label)});
    item.click();
  })()`)

  await send('Runtime.enable')
  await send('Page.enable')
  await waitFor('Boolean(document.querySelector(".desktop-shell"))')
  await evaluate('window.astraDesktop.dismissFileAccessGuide()')
  await openAppNavigation(evaluate, waitFor, '数据导入')
  await waitFor('Boolean(document.querySelector(".codex-workspace-mode"))')
  await waitFor('document.querySelector(".codex-source-card")?.textContent.includes("保留 Git 改动")')
  await screenshot('codex-import-worktree-1440', 1440, 900)

  await clickText('.codex-source-card button', '选择内容')
  if (process.env.DEBUG_ONLY) console.log(await evaluate('document.body.innerText'))
  await waitFor('Boolean(document.querySelector(".codex-import-selection-modal .ant-modal"))')
  await screenshot('codex-import-selection-1440', 1440, 900)
  await clickText('.codex-selection-workspace-tools button', '清空')
  await evaluate(`(() => {
    const input = document.querySelector('input[aria-label="搜索 Codex 工作区"]');
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, 'matirxflow');
    input.dispatchEvent(new Event('input', { bubbles: true }));
  })()`)
  await waitFor('document.querySelectorAll(".codex-selection-workspace-item").length === 1')
  await evaluate('document.querySelector(".codex-selection-workspace-item input").click()')
  await clickText('.codex-selection-resources .ant-checkbox-wrapper', 'Skill（')
  await clickText('.codex-import-selection-modal .ant-modal-footer button', '使用选择')
  if (process.env.DEBUG_ONLY) console.log(await evaluate('document.body.innerText'))
  await waitFor('document.body.innerText.includes("已自定义内容")')
  await screenshot('codex-import-selected-1440', 1440, 900)
  await clickText('.codex-workspace-mode button', '恢复全部')
  await waitFor('document.body.innerText.includes("全部内容")')

  await clickText('.codex-source-card button', '选择内容')
  await clickText('.codex-selection-workspace-tools button', '清空')
  await evaluate('document.querySelector(".codex-selection-workspace-item input").focus()')
  await press(' ', 'Space', 32)
  await waitFor('document.querySelector(".codex-selection-workspace-item input").checked')
  await clickText('.codex-import-selection-modal .ant-modal-footer button', '取消')

  await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: false })
  await clickText('.codex-source-card button', '选择内容')
  await waitFor('Boolean(document.querySelector(".codex-import-selection-modal .ant-modal"))')
  await new Promise((resolve) => setTimeout(resolve, 300))
  const mobileScreenshot = await send('Page.captureScreenshot', { format: 'png', captureBeyondViewport: false })
  await writeFile(path.join(evidence, 'codex-import-worktree-390.png'), Buffer.from(mobileScreenshot.data, 'base64'))
  const layout = await evaluate(`(() => {
    const mode = document.querySelector('.codex-import-selection-modal .ant-modal');
    const rect = mode.getBoundingClientRect();
    return {
      viewport: window.innerWidth,
      documentWidth: document.documentElement.scrollWidth,
      modeLeft: rect.left,
      modeRight: rect.right,
      modeWidth: rect.width,
      activeElement: document.activeElement?.tagName,
    };
  })()`)
  assert(layout.documentWidth <= layout.viewport, `Unexpected horizontal overflow: ${JSON.stringify(layout)}`)
  assert(layout.modeLeft >= 0 && layout.modeRight <= layout.viewport, `Selection modal is clipped: ${JSON.stringify(layout)}`)
  assert.equal(errors.length, 0, JSON.stringify(errors))
  await writeFile(path.join(evidence, 'codex-import-worktree-result.json'), `${JSON.stringify({ layout, errors, screenshots: ['codex-import-worktree-1440.png', 'codex-import-selection-1440.png', 'codex-import-selected-1440.png', 'codex-import-worktree-390.png'] }, null, 2)}\n`)
  console.log(JSON.stringify({ ok: true, layout }))
} finally {
  if (socket) socket.close()
  child.kill('SIGTERM')
  await new Promise((resolve) => setTimeout(resolve, 300))
  await rm(temporary, { recursive: true, force: true })
}
