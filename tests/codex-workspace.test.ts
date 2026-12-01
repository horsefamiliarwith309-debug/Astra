import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { chmod, lstat, mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'

const state = vi.hoisted(() => ({ userData: '' }))
vi.mock('electron', () => ({
  app: { getPath: (name: string) => name === 'userData' ? state.userData : '/tmp' },
}))

import { codexWorkspaceRoot, copyCodexWorkspace, isCodexWorkspacePath } from '../src/main/codex-workspace'

const execute = promisify(execFile)

describe('copyCodexWorkspace', () => {
  let root = ''
  let source = ''
  let codexHome = ''

  beforeEach(async () => {
    root = await mkdtemp(path.join(os.tmpdir(), 'astra-codex-workspace-'))
    state.userData = path.join(root, 'app')
    codexHome = path.join(root, 'codex')
    source = path.join(root, 'project')
    await mkdir(state.userData, { recursive: true })
    await mkdir(codexHome, { recursive: true })
    await mkdir(source, { recursive: true })
    vi.stubEnv('CODEX_HOME', codexHome)
  })

  afterEach(async () => {
    vi.unstubAllEnvs()
    await rm(root, { recursive: true, force: true })
  })

  it('copies project files into an independent Git worktree', async () => {
    await writeFile(path.join(source, 'index.ts'), 'export const value = 1\n')
    await writeFile(path.join(source, '.gitignore'), 'node_modules\n')
    await writeFile(path.join(source, '.env.example'), 'EXAMPLE=value\n')
    await mkdir(path.join(source, '.codex'), { recursive: true })
    await writeFile(path.join(source, '.codex', 'config.toml'), 'model = "test"\n')
    await mkdir(path.join(source, 'node_modules'), { recursive: true })
    await writeFile(path.join(source, 'node_modules', 'cache.txt'), 'generated\n')
    await execute('git', ['init', '--quiet', source])
    await execute('git', ['-C', source, 'config', 'user.name', 'Test'])
    await execute('git', ['-C', source, 'config', 'user.email', 'test@example.invalid'])
    await execute('git', ['-C', source, 'add', '.'])
    await execute('git', ['-C', source, 'commit', '--quiet', '-m', 'Initial'])

    const copy = await copyCodexWorkspace(source)
    expect(copy.path.startsWith(codexWorkspaceRoot())).toBe(true)
    expect(copy.path).not.toBe(source)
    expect(isCodexWorkspacePath(copy.path)).toBe(true)
    expect(await readFile(path.join(copy.path, 'index.ts'), 'utf8')).toBe('export const value = 1\n')
    expect(await readFile(path.join(copy.path, '.gitignore'), 'utf8')).toBe('node_modules\n')
    expect(await readFile(path.join(copy.path, '.env.example'), 'utf8')).toBe('EXAMPLE=value\n')
    expect(await readFile(path.join(copy.path, '.codex', 'config.toml'), 'utf8')).toBe('model = "test"\n')
    expect((await readdir(path.join(copy.path))).includes('node_modules')).toBe(false)
    expect((await lstat(path.join(copy.path, '.git'))).isFile()).toBe(true)
    expect((await execute('git', ['-C', copy.path, 'log', '--oneline'])).stdout).toContain('Initial')
    expect((await execute('git', ['-C', copy.path, 'remote', '-v'])).stdout.trim()).toBe('')
    expect((await execute('git', ['-C', source, 'worktree', 'list', '--porcelain'])).stdout).toContain(copy.path)

    await writeFile(path.join(copy.path, 'index.ts'), 'export const value = 2\n')
    expect(await readFile(path.join(source, 'index.ts'), 'utf8')).toBe('export const value = 1\n')
    await writeFile(path.join(source, 'index.ts'), 'export const value = 3\n')
    expect(await readFile(path.join(copy.path, 'index.ts'), 'utf8')).toBe('export const value = 2\n')
    const reused = await copyCodexWorkspace(source)
    expect(reused.path).toBe(copy.path)
    expect(await readFile(path.join(reused.path, 'index.ts'), 'utf8')).toBe('export const value = 2\n')
  })

  it('preserves working tree changes and untracked files while pruning generated results', async () => {
    await mkdir(path.join(source, 'docs'), { recursive: true })
    await writeFile(path.join(source, 'tracked.txt'), 'committed\n')
    await execute('git', ['init', '--quiet', source])
    await execute('git', ['-C', source, 'config', 'user.name', 'Test'])
    await execute('git', ['-C', source, 'config', 'user.email', 'test@example.invalid'])
    await execute('git', ['-C', source, 'add', 'tracked.txt'])
    await execute('git', ['-C', source, 'commit', '--quiet', '-m', 'Initial'])
    await writeFile(path.join(source, 'tracked.txt'), 'working tree change\n')
    await writeFile(path.join(source, 'docs', 'untracked.md'), 'keep this result\n')
    for (const [relative, content] of [
      ['.runtime/run.db', 'runtime'],
      ['qa-results/result.json', '{}'],
      ['moi-automation-migration/evidence/run.json', '{}'],
      ['node_modules/package/index.js', 'generated'],
    ] as const) {
      const filePath = path.join(source, relative)
      await mkdir(path.dirname(filePath), { recursive: true })
      await writeFile(filePath, content)
    }

    const copy = await copyCodexWorkspace(source)
    expect(await readFile(path.join(copy.path, 'tracked.txt'), 'utf8')).toBe('working tree change\n')
    expect(await readFile(path.join(copy.path, 'docs', 'untracked.md'), 'utf8')).toBe('keep this result\n')
    for (const relative of ['.runtime', 'qa-results', 'moi-automation-migration/evidence', 'node_modules']) {
      await expect(lstat(path.join(copy.path, relative))).rejects.toThrow()
    }
    expect((await execute('git', ['-C', source, 'diff', '--cached', '--quiet'])).stdout).toBe('')
    const marker = JSON.parse(await readFile(path.join(path.dirname(copy.path), 'import.json'), 'utf8'))
    expect(marker).toMatchObject({ version: 2, layout: 'worktree', mode: 'git' })
  })

  it('prunes read-only generated directories without changing the source permissions', async () => {
    await writeFile(path.join(source, 'tracked.txt'), 'committed\n')
    await execute('git', ['init', '--quiet', source])
    await execute('git', ['-C', source, 'config', 'user.name', 'Test'])
    await execute('git', ['-C', source, 'config', 'user.email', 'test@example.invalid'])
    await execute('git', ['-C', source, 'add', '.'])
    await execute('git', ['-C', source, 'commit', '--quiet', '-m', 'Initial'])
    const evidence = path.join(source, 'moi-automation-migration', 'evidence')
    const copies = path.join(evidence, 'baseline', 'copies')
    await mkdir(copies, { recursive: true })
    await writeFile(path.join(copies, 'result.json'), '{}')
    await chmod(path.join(copies, 'result.json'), 0o444)
    await chmod(copies, 0o555)
    await chmod(path.dirname(copies), 0o555)
    await chmod(evidence, 0o555)

    const copy = await copyCodexWorkspace(source)
    await expect(lstat(path.join(copy.path, 'moi-automation-migration', 'evidence'))).rejects.toThrow()
    expect((await lstat(evidence)).mode & 0o777).toBe(0o555)
    expect((await lstat(copies)).mode & 0o777).toBe(0o555)
    expect(await readFile(path.join(copies, 'result.json'), 'utf8')).toBe('{}')
    await chmod(evidence, 0o755)
    await chmod(path.dirname(copies), 0o755)
    await chmod(copies, 0o755)
  })

  it('upgrades a legacy full copy without losing its edits or following a newer source HEAD', async () => {
    await writeFile(path.join(source, 'tracked.txt'), 'committed\n')
    await execute('git', ['init', '--quiet', source])
    await execute('git', ['-C', source, 'config', 'user.name', 'Test'])
    await execute('git', ['-C', source, 'config', 'user.email', 'test@example.invalid'])
    await execute('git', ['-C', source, 'add', '.'])
    await execute('git', ['-C', source, 'commit', '--quiet', '-m', 'Initial'])
    const initialHead = (await execute('git', ['-C', source, 'rev-parse', 'HEAD'])).stdout.trim()
    const resolvedSource = await execute('realpath', [source]).then(({ stdout }) => stdout.trim())
    const id = createHash('sha256').update(resolvedSource).digest('hex').slice(0, 20)
    const container = path.join(codexWorkspaceRoot(), id)
    const legacy = path.join(container, 'repository')
    await mkdir(container, { recursive: true })
    await execute('cp', ['-cR', source, legacy])
    await writeFile(path.join(container, 'import.json'), `${JSON.stringify({
      version: 1,
      sourcePath: resolvedSource,
      sourceAvailable: true,
      importedAt: new Date().toISOString(),
      mode: 'git',
      projectPath: 'repository',
    })}\n`)
    await writeFile(path.join(legacy, 'tracked.txt'), 'Astra edit\n')
    await writeFile(path.join(legacy, 'untracked.md'), 'keep Astra output\n')
    await mkdir(path.join(legacy, '.runtime'), { recursive: true })
    await writeFile(path.join(legacy, '.runtime', 'run.db'), 'regenerable')
    await writeFile(path.join(source, 'tracked.txt'), 'source edit\n')
    await writeFile(path.join(source, 'new-source-file.txt'), 'new source commit\n')
    await execute('git', ['-C', source, 'add', '.'])
    await execute('git', ['-C', source, 'commit', '--quiet', '-m', 'Second'])

    const copy = await copyCodexWorkspace(source, { upgradeLegacy: true })
    expect(copy.path).toBe(legacy)
    expect(await readFile(path.join(copy.path, 'tracked.txt'), 'utf8')).toBe('Astra edit\n')
    expect(await readFile(path.join(copy.path, 'untracked.md'), 'utf8')).toBe('keep Astra output\n')
    await expect(lstat(path.join(copy.path, '.runtime'))).rejects.toThrow()
    await expect(lstat(path.join(copy.path, 'new-source-file.txt'))).rejects.toThrow()
    expect((await execute('git', ['-C', copy.path, 'rev-parse', 'HEAD'])).stdout.trim()).toBe(initialHead)
    expect((await lstat(path.join(copy.path, '.git'))).isFile()).toBe(true)
    expect(await readFile(path.join(source, 'new-source-file.txt'), 'utf8')).toBe('new source commit\n')
    expect(await readdir(codexWorkspaceRoot())).toEqual([id])
  })

  it('upgrades a legacy repository that has no commit yet', async () => {
    await writeFile(path.join(source, 'uncommitted.txt'), 'source version\n')
    await execute('git', ['init', '--quiet', source])
    const resolvedSource = await execute('realpath', [source]).then(({ stdout }) => stdout.trim())
    const id = createHash('sha256').update(resolvedSource).digest('hex').slice(0, 20)
    const container = path.join(codexWorkspaceRoot(), id)
    const legacy = path.join(container, 'repository')
    await mkdir(container, { recursive: true })
    await execute('cp', ['-cR', source, legacy])
    await writeFile(path.join(container, 'import.json'), `${JSON.stringify({
      version: 1,
      sourcePath: resolvedSource,
      sourceAvailable: true,
      importedAt: new Date().toISOString(),
      mode: 'git',
      projectPath: 'repository',
    })}\n`)
    await writeFile(path.join(legacy, 'uncommitted.txt'), 'Astra version\n')
    await mkdir(path.join(legacy, 'qa-results'), { recursive: true })
    await writeFile(path.join(legacy, 'qa-results', 'result.json'), '{}')

    const copy = await copyCodexWorkspace(source, { upgradeLegacy: true })
    expect(await readFile(path.join(copy.path, 'uncommitted.txt'), 'utf8')).toBe('Astra version\n')
    await expect(lstat(path.join(copy.path, 'qa-results'))).rejects.toThrow()
    expect((await lstat(path.join(copy.path, '.git'))).isDirectory()).toBe(true)
    expect((await execute('git', ['-C', copy.path, 'status', '--short'])).stdout).toContain('uncommitted.txt')
    expect(JSON.parse(await readFile(path.join(container, 'import.json'), 'utf8'))).toMatchObject({ version: 2, layout: 'worktree' })
  })

  it('copies initialized Git repositories that do not have a first commit', async () => {
    await writeFile(path.join(source, 'uncommitted.txt'), 'work in progress\n')
    await execute('git', ['init', '--quiet', source])

    const copy = await copyCodexWorkspace(source)
    expect(await readFile(path.join(copy.path, 'uncommitted.txt'), 'utf8')).toBe('work in progress\n')
    expect((await lstat(path.join(copy.path, '.git'))).isDirectory()).toBe(true)
    expect((await execute('git', ['-C', copy.path, 'remote', '-v'])).stdout.trim()).toBe('')
  })

  it('preserves Git context when the Codex cwd is a repository subdirectory', async () => {
    const repository = path.join(root, 'repository')
    const nested = path.join(repository, 'packages', 'app')
    await mkdir(nested, { recursive: true })
    await writeFile(path.join(repository, 'root.txt'), 'repository root\n')
    await writeFile(path.join(nested, 'nested.txt'), 'nested project\n')
    await execute('git', ['init', '--quiet', repository])
    await execute('git', ['-C', repository, 'config', 'user.name', 'Test'])
    await execute('git', ['-C', repository, 'config', 'user.email', 'test@example.invalid'])
    await execute('git', ['-C', repository, 'add', '.'])
    await execute('git', ['-C', repository, 'commit', '--quiet', '-m', 'Initial'])

    const copy = await copyCodexWorkspace(nested)
    expect(copy.path.endsWith(path.join('repository', 'packages', 'app'))).toBe(true)
    expect(await readFile(path.join(copy.path, 'nested.txt'), 'utf8')).toBe('nested project\n')
    expect(await readFile(path.join(path.dirname(copy.path), '..', 'root.txt'), 'utf8')).toBe('repository root\n')
    expect((await execute('git', ['-C', copy.path, 'log', '--oneline'])).stdout).toContain('Initial')
    expect((await execute('git', ['-C', copy.path, 'remote', '-v'])).stdout.trim()).toBe('')
  })

  it('dereferences external symlinks without changing the source link', async () => {
    const external = path.join(root, 'external.txt')
    await writeFile(external, 'external content\n')
    await symlink(external, path.join(source, 'linked.txt'))

    const copy = await copyCodexWorkspace(source)
    expect((await lstat(path.join(copy.path, 'linked.txt'))).isSymbolicLink()).toBe(false)
    expect(await readFile(path.join(copy.path, 'linked.txt'), 'utf8')).toBe('external content\n')
    expect((await lstat(path.join(source, 'linked.txt'))).isSymbolicLink()).toBe(true)
  })

  it('refreshes source availability without replacing the Astra-owned mirror', async () => {
    const copy = await copyCodexWorkspace(source)
    await writeFile(path.join(copy.path, 'local.txt'), 'Astra work\n')
    await rm(source, { recursive: true })
    expect((await copyCodexWorkspace(source)).sourceAvailable).toBe(false)
    await mkdir(source, { recursive: true })
    const restored = await copyCodexWorkspace(source)
    expect(restored.sourceAvailable).toBe(true)
    expect(restored.path).toBe(copy.path)
    expect(await readFile(path.join(restored.path, 'local.txt'), 'utf8')).toBe('Astra work\n')
  })

  it('serializes concurrent imports of the same source workspace', async () => {
    await writeFile(path.join(source, 'file.txt'), 'source\n')
    const [first, second] = await Promise.all([copyCodexWorkspace(source), copyCodexWorkspace(source)])
    expect(first.path).toBe(second.path)
    expect(await readFile(path.join(first.path, 'file.txt'), 'utf8')).toBe('source\n')
  })

  it('copies Codex-managed worktrees without modifying their source', async () => {
    const worktree = path.join(codexHome, 'worktrees', 'task', 'project')
    await mkdir(worktree, { recursive: true })
    await writeFile(path.join(worktree, 'file.txt'), 'source work\n')
    const copy = await copyCodexWorkspace(worktree)
    expect(copy.sourceAvailable).toBe(true)
    expect(isCodexWorkspacePath(copy.path)).toBe(true)
    await writeFile(path.join(copy.path, 'file.txt'), 'Astra work\n')
    expect(await readFile(path.join(worktree, 'file.txt'), 'utf8')).toBe('source work\n')
  })

  it('does not copy the system temporary directory as a project', async () => {
    const copy = await copyCodexWorkspace(os.tmpdir())
    expect(copy.sourceAvailable).toBe(false)
    expect(await readdir(copy.path)).toEqual([])
    const systemTemporary = await copyCodexWorkspace('/tmp')
    expect(systemTemporary.sourceAvailable).toBe(false)
    expect(await readdir(systemTemporary.path)).toEqual([])
  })

  it('rejects Codex home and creates an empty isolated workspace for a missing source', async () => {
    await expect(copyCodexWorkspace(codexHome)).rejects.toThrow('Codex 配置目录')
    const missing = path.join(root, 'missing-project')
    const copy = await copyCodexWorkspace(missing)
    expect(copy.sourceAvailable).toBe(false)
    expect(await readdir(copy.path)).toEqual([])
  })

  it('does not recreate a deleted workspace during read-only recovery', async () => {
    await writeFile(path.join(source, 'file.txt'), 'source\n')
    const copy = await copyCodexWorkspace(source, { allowCreate: false })
    expect(copy.sourceAvailable).toBe(false)
    expect(isCodexWorkspacePath(copy.path)).toBe(true)
    await expect(lstat(copy.path)).rejects.toThrow()
  })
})
