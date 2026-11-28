#!/usr/bin/env node
import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs'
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
if (args[0] === 'work') {
  const statePath = process.env.ASTRA_FAKE_WORK_STATE
  if (!statePath) process.exit(1)
  const doneWhen = []
  for (let index = 2; index < args.length; index += 1) {
    if (args[index] === '--done-when' && args[index + 1]) {
      doneWhen.push(args[index + 1])
      index += 1
    }
  }
  if (args[1] === 'start') {
    const state = { workId: 'work-test-1', branchId: 'branch-test-1', goal: args[2], doneWhen, continued: false }
    writeFileSync(statePath, JSON.stringify(state))
    process.stderr.write(`Work ${state.workId} · branch ${state.branchId}\n`)
    setTimeout(() => process.exit(0), 80)
  } else if (args[1] === 'show') {
    const state = JSON.parse(readFileSync(statePath, 'utf8'))
    console.log(JSON.stringify({
      work: {
        overview: {
          work_id: state.workId,
          goal: { goal: state.goal },
          criteria: { member_count: state.doneWhen.length },
          delivery_branch: { branch_id: state.branchId },
          delivery: {
            status: state.continued ? 'ready_for_review' : 'verification_required',
            required_criterion_count: state.doneWhen.length,
            satisfied_criterion_count: state.continued ? state.doneWhen.length : 0,
          },
        },
      },
      task_graph: {
        entries: [
          {
            item_id: 'task-1',
            objective: '实现核心改动',
            expected_result: '核心逻辑完成并通过单元测试',
            execution: { status: state.continued ? 'completed' : 'running' },
            delivery: { status: state.continued ? 'delivered' : 'unreported', summary: state.continued ? '单元测试通过' : '' },
            verification: { status: state.continued ? 'evidence_available' : 'unknown' },
          },
          {
            item_id: 'task-2',
            objective: '完成验收',
            expected_result: '窄屏与桌面验收通过',
            execution: { status: state.continued ? 'completed' : 'not_started' },
            delivery: { status: state.continued ? 'delivered' : 'unreported', summary: state.continued ? '验收完成' : '' },
            verification: { status: state.continued ? 'evidence_available' : 'unknown' },
          },
        ],
        dependencies: { entries: [{ predecessor_item_id: 'task-1', successor_item_id: 'task-2', kind: 'dependency' }] },
      },
    }))
    process.exit(0)
  } else if (args[1] === 'continue') {
    const state = JSON.parse(readFileSync(statePath, 'utf8'))
    state.continued = true
    writeFileSync(statePath, JSON.stringify(state))
    process.stderr.write(`Work ${state.workId} · branch ${state.branchId}\n`)
    setTimeout(() => process.exit(0), 80)
  } else {
    process.exit(1)
  }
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
