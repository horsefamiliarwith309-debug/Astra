#!/usr/bin/env node
import { appendFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import readline from 'node:readline'

const args = process.argv.slice(2)
if (args.includes('--version')) {
  console.log('astra 0.0.0-test')
  process.exit(0)
}
if (args[0] === 'auth' && args[1] === 'status') {
  console.log('Signed in to MOI.')
  process.exit(0)
}
if (args[0] === 'model' && args[1] === 'list') {
  console.log(JSON.stringify({ items: [{ name: 'test-model', description: 'Deterministic acceptance model', context_window: 128000, is_active: true }] }))
  process.exit(0)
}

let turnSequence = 0
const input = readline.createInterface({ input: process.stdin, crlfDelay: Infinity })
function send(frame) {
  process.stdout.write(`${JSON.stringify(frame)}\n`)
}
function recordTurn(params) {
  if (!process.env.ASTRA_FAKE_TURN_LOG) return
  const text = (params.input || []).map((item) => item.text || '').join('\n')
  appendFileSync(process.env.ASTRA_FAKE_TURN_LOG, `${JSON.stringify({ threadId: params.threadId, text })}\n`)
}

input.on('line', (line) => {
  if (!line.trim()) return
  const frame = JSON.parse(line)
  if (frame.method === 'thread/start') {
    send({ jsonrpc: '2.0', id: frame.id, result: { thread: { id: `fake-thread-${randomUUID()}` } } })
    return
  }
  if (frame.method === 'turn/start') {
    turnSequence += 1
    const turnId = `fake-turn-${turnSequence}`
    recordTurn(frame.params || {})
    send({ jsonrpc: '2.0', id: frame.id, result: { turn: { id: turnId } } })
    setTimeout(() => {
      const text = '已完成测试任务。'
      send({ jsonrpc: '2.0', method: 'item/agentMessage/delta', params: { delta: text } })
      send({ jsonrpc: '2.0', method: 'item/completed', params: { item: { type: 'agentMessage', text } } })
      send({ jsonrpc: '2.0', method: 'turn/completed', params: { status: 'completed', turn: { id: turnId } } })
    }, 40)
    return
  }
  send({ jsonrpc: '2.0', id: frame.id, result: {} })
})
input.on('close', () => process.exit(0))
process.stdin.resume()
