#!/usr/bin/env node
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs'

const args = process.argv.slice(2)
const statePath = process.env.ASTRA_FAKE_LOGIN_STATE
const behaviorPath = process.env.ASTRA_FAKE_LOGIN_BEHAVIOR
const logPath = process.env.ASTRA_FAKE_LOGIN_LOG

function signedIn() {
  return statePath && readFileSync(statePath, 'utf8').trim() === 'signed-in'
}

if (args.includes('--version')) {
  console.log('astra 0.2.15-login-test')
  process.exit(0)
}

if (args[0] === 'auth' && args[1] === 'status') {
  console.log(signedIn() ? 'Signed in to MOI.\nAccount: isolated-test' : 'Not signed in to MOI.\nRun astra login.')
  process.exit(0)
}

if (args[0] === 'model' && args[1] === 'list') {
  console.log(JSON.stringify({
    items: signedIn()
      ? [{ name: 'login-test-model', description: 'Available after login', context_window: 128000, is_active: true }]
      : [],
  }))
  process.exit(0)
}

if (args[0] === 'skill' && args[1] === 'list') {
  console.log(JSON.stringify({ skills: [], total: 0, next_cursor: null }))
  process.exit(0)
}

if (args[0] === 'permissions' && args[1] === 'trace') process.exit(0)

if (args[0] === 'login') {
  if (logPath) appendFileSync(logPath, 'login\n')
  const behavior = behaviorPath ? readFileSync(behaviorPath, 'utf8').trim() : 'succeed'
  if (behavior === 'fail') {
    process.stderr.write('模拟浏览器启动失败\n')
    process.exitCode = 1
  } else {
    setTimeout(() => {
      writeFileSync(statePath, 'signed-in')
      process.exit(0)
    }, Number(process.env.ASTRA_FAKE_LOGIN_DELAY_MS || 1_200))
  }
} else {
  process.exit(1)
}
