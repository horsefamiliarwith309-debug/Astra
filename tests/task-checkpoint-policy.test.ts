import { describe, expect, it } from 'vitest'
import type { RunStep, RunStepKind } from '@shared/types'
import { shouldCreateStepCheckpoint } from '../src/main/task-checkpoint-policy'

function step(kind: RunStepKind, id: string, detail = ''): RunStep {
  return { id, kind, title: kind, detail, status: 'completed', startedAt: '2026-12-04T00:00:00Z', completedAt: '2026-12-04T00:00:01Z' }
}

describe('intermediate checkpoint policy', () => {
  it('creates a recovery point after an edit and verification phase', () => {
    const steps = [step('edit', 'edit'), step('command', 'verify', 'pnpm test')]
    expect(shouldCreateStepCheckpoint(steps, 0)).toBe(true)
    expect(shouldCreateStepCheckpoint(steps, steps.length)).toBe(false)
  })

  it('does not checkpoint short read-only or unverified edit bursts', () => {
    expect(shouldCreateStepCheckpoint([step('read', 'read'), step('search', 'search')], 0)).toBe(false)
    expect(shouldCreateStepCheckpoint([step('edit', 'edit'), step('edit', 'edit-2')], 0)).toBe(false)
    expect(shouldCreateStepCheckpoint([step('command', 'verify', 'pnpm test')], 0)).toBe(false)
  })

  it('uses long mixed phases as a fallback and deduplicates by step count', () => {
    const steps = Array.from({ length: 6 }, (_, index) => step(index % 2 ? 'search' : 'web', `step-${index}`))
    expect(shouldCreateStepCheckpoint(steps, 0)).toBe(true)
    expect(shouldCreateStepCheckpoint(steps, 6)).toBe(false)
  })

  it('treats a completed delegated objective as a meaningful boundary', () => {
    expect(shouldCreateStepCheckpoint([step('subagent', 'subagent')], 0)).toBe(true)
  })
})
