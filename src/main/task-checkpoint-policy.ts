import type { RunStep } from '@shared/types'

const VERIFICATION_COMMAND = /\b(?:tests?|check|lint|typecheck|build|pytest|vitest|jest|cargo\s+(?:test|check|clippy)|go\s+test|pnpm|npm|yarn|bun)\b/i

export function shouldCreateStepCheckpoint(steps: RunStep[], previousStepCount: number): boolean {
  const fresh = steps.slice(previousStepCount).filter((step) => step.status === 'completed')
  if (fresh.length === 0) return false

  // A completed edit followed by a verification command is a recoverable phase.
  let edited = false
  for (const step of fresh) {
    if (step.kind === 'edit') edited = true
    if (edited && step.kind === 'command' && VERIFICATION_COMMAND.test(`${step.title} ${step.detail}`)) return true
  }

  // A finished delegated objective is another meaningful boundary.
  if (fresh.some((step) => step.kind === 'subagent')) return true

  // Long mixed phases still get a recovery point even when the CLI does not emit
  // a conventional verification command. Read-only bursts stay quiet.
  const meaningful = fresh.filter((step) => !['thinking', 'message', 'read'].includes(step.kind))
  return meaningful.length >= 6 && new Set(meaningful.map((step) => step.kind)).size >= 2
}
