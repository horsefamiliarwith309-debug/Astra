import { execFileSync, spawnSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const removeScript = fileURLToPath(new URL('../scripts/remove-worktree.sh', import.meta.url))

describe('remove-worktree', () => {
  it('preserves Codex-managed worktrees and removes project-owned worktrees', () => {
    const root = mkdtempSync(path.join(tmpdir(), 'astra-remove-worktree-'))
    const repo = path.join(root, 'repo')
    const scripts = path.join(repo, 'scripts')
    const script = path.join(scripts, 'remove-worktree.sh')
    const codexHome = path.join(root, 'codex-home')
    const protectedPath = path.join(codexHome, 'worktrees', 'protected')
    const removablePath = path.join(root, 'project-worktrees', 'removable')
    const git = (...args: string[]) => execFileSync('git', args, { cwd: repo, stdio: 'pipe' })
    const runCleanup = (branch: string) => spawnSync('bash', [script, branch], {
      cwd: repo,
      env: { ...process.env, CODEX_HOME: codexHome },
      encoding: 'utf8',
    })

    mkdirSync(scripts, { recursive: true })
    mkdirSync(path.dirname(protectedPath), { recursive: true })
    mkdirSync(path.dirname(removablePath), { recursive: true })
    copyFileSync(removeScript, script)
    writeFileSync(path.join(repo, 'README.md'), 'test\n')

    try {
      git('init', '-b', 'main')
      git('config', 'user.name', 'Test User')
      git('config', 'user.email', 'test@example.com')
      git('add', 'README.md')
      git('commit', '-m', 'Initial')

      git('worktree', 'add', '-b', 'fix/protected', protectedPath)
      const protectedResult = runCleanup('fix/protected')
      expect(protectedResult.status).toBe(1)
      expect(protectedResult.stderr).toContain('Hand off')
      expect(existsSync(protectedPath)).toBe(true)
      expect(execFileSync('git', ['branch', '--list', 'fix/protected'], { cwd: repo, encoding: 'utf8' })).toContain('fix/protected')

      git('worktree', 'add', '-b', 'fix/removable', removablePath)
      const removableResult = runCleanup('fix/removable')
      expect(removableResult.status).toBe(0)
      expect(existsSync(removablePath)).toBe(false)
      expect(execFileSync('git', ['branch', '--list', 'fix/removable'], { cwd: repo, encoding: 'utf8' })).toBe('')
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })
})
