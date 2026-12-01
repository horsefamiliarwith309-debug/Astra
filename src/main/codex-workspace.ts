import { app } from 'electron'
import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { lstatSync } from 'node:fs'
import { cp, lstat, mkdir, readFile, readdir, realpath, rename, rm, stat, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'

const execute = promisify(execFile)
const EXCLUDED_DIRECTORIES = new Set([
  'node_modules', '.venv', 'venv', '__pycache__', '.pytest_cache', '.mypy_cache', '.ruff_cache',
  '.cache', '.next', '.nuxt', 'coverage', 'target', 'Pods', 'DerivedData', '.gradle',
  'astra-desktop-worktrees', 'out', 'release', '.runtime', '.tmp', 'qa-results',
  'test-results', 'test-evidence', 'playwright-report', 'retest',
])

const EXCLUDED_RESULT_PATHS = [
  'moi-automation-migration/evidence',
  'production-compat-test/results',
]

type WorkspaceMarker = {
  version: 1 | 2
  sourcePath: string
  sourceAvailable: boolean
  importedAt: string
  mode: 'git' | 'files'
  projectPath: string
  layout?: 'worktree'
  cloneMethod?: 'apfs' | 'copy'
}

export type CodexWorkspaceOptions = {
  upgradeLegacy?: boolean
  allowCreate?: boolean
}

export type CodexWorkspaceCopy = {
  path: string
  sourcePath: string
  sourceAvailable: boolean
}

export function codexWorkspaceRoot(): string {
  return path.join(app.getPath('userData'), 'workspaces', 'codex')
}

export function isCodexWorkspacePath(workspacePath: string): boolean {
  return isInside(codexWorkspaceRoot(), path.resolve(workspacePath))
}

export async function removeAllCodexWorkspaces(): Promise<string[]> {
  const root = codexWorkspaceRoot()
  const failures: string[] = []
  for (const entry of await readdir(root, { withFileTypes: true }).catch(() => [])) {
    if (!entry.isDirectory()) continue
    const container = path.join(root, entry.name)
    const marker = await readMarker(path.join(container, 'import.json'))
    const repository = path.join(container, 'repository')
    if (!marker || marker.version !== 2 || marker.mode !== 'git' || marker.layout !== 'worktree') continue
    if (!await pathExists(path.join(repository, '.git')) || !(await lstat(path.join(repository, '.git'))).isFile() || !await pathExists(marker.sourcePath)) continue
    await execute('git', ['-C', marker.sourcePath, 'worktree', 'remove', '--force', repository], { timeout: 30_000 })
      .catch((error) => { failures.push(`${repository}: ${error instanceof Error ? error.message : String(error)}`) })
  }
  await makeWritableTree(root).catch(() => undefined)
  await rm(root, { recursive: true, force: true })
  await mkdir(root, { recursive: true })
  return failures
}

const workspaceImports = new Map<string, Promise<CodexWorkspaceCopy>>()

export async function upgradeLegacyCodexWorkspaces(options: { sourcePaths?: string[] } = {}) {
  const root = codexWorkspaceRoot()
  const selectedSources = options.sourcePaths ? new Set(await Promise.all(options.sourcePaths.map(canonicalPath))) : null
  const results: Array<{ sourcePath: string; upgraded: boolean; reason?: string }> = []
  for (const entry of await readdir(root, { withFileTypes: true }).catch(() => [])) {
    if (!entry.isDirectory() || entry.name.startsWith('.')) continue
    const marker = await readMarker(path.join(root, entry.name, 'import.json'))
    if (!marker || marker.version !== 1) continue
    if (selectedSources && !selectedSources.has(await canonicalPath(marker.sourcePath))) continue
    try {
      const after = await copyCodexWorkspace(marker.sourcePath, { upgradeLegacy: true })
      const upgraded = (await readMarker(path.join(root, entry.name, 'import.json')))?.version === 2
      results.push({ sourcePath: after.sourcePath, upgraded })
    } catch (error) {
      results.push({ sourcePath: marker.sourcePath, upgraded: false, reason: error instanceof Error ? error.message : String(error) })
    }
  }
  return results
}

export async function copyCodexWorkspace(sourcePath: string, options: CodexWorkspaceOptions = {}): Promise<CodexWorkspaceCopy> {
  const key = await canonicalPath(path.resolve(sourcePath))
  const active = workspaceImports.get(key)
  if (active) return active
  const pending = copyCodexWorkspaceUnlocked(sourcePath, options).finally(() => {
    if (workspaceImports.get(key) === pending) workspaceImports.delete(key)
  })
  workspaceImports.set(key, pending)
  return pending
}

async function copyCodexWorkspaceUnlocked(sourcePath: string, options: CodexWorkspaceOptions): Promise<CodexWorkspaceCopy> {
  const requested = await canonicalPath(path.resolve(sourcePath))
  const codexHome = await canonicalPath(path.resolve(process.env.CODEX_HOME || path.join(os.homedir(), '.codex')))
  const root = await canonicalPath(codexWorkspaceRoot())
  const temporaryRoots = await Promise.all([os.tmpdir(), '/tmp'].map(canonicalPath))
  const managedWorktrees = path.join(codexHome, 'worktrees')
  if (requested === path.parse(requested).root || requested === codexHome
    || isInside(codexHome, requested) && !isInside(managedWorktrees, requested)) {
    throw new Error('不能把 Codex 配置目录或系统根目录导入为工作区。')
  }
  if (!temporaryRoots.includes(requested) && (requested === root || isInside(requested, root) || isInside(root, requested))) {
    throw new Error('导入目录不能位于 Astra Desktop 工作区内部。')
  }
  const sourceAvailable = await isWorkspaceSourceAvailable(requested)
  const resolvedSource = requested
  const id = createHash('sha256').update(resolvedSource).digest('hex').slice(0, 20)
  const destinationRoot = codexWorkspaceRoot()
  const container = path.join(destinationRoot, id)
  const markerPath = path.join(container, 'import.json')
  const existing = await readMarker(markerPath)
  let legacy: { marker: WorkspaceMarker; projectPath: string } | null = null
  if (existing?.sourcePath === resolvedSource) {
    const relativeProjectPath = existing.projectPath || 'project'
    const existingProjectPath = path.resolve(container, relativeProjectPath)
    if (!isInside(container, existingProjectPath)) throw new Error('Astra Desktop 导入副本标记无效。')
    const sourceAvailable = await isWorkspaceSourceAvailable(requested)
    if (existing.version === 1 && options.upgradeLegacy && sourceAvailable) {
      legacy = { marker: existing, projectPath: existingProjectPath }
    } else {
      if (existing.sourceAvailable !== sourceAvailable) {
        existing.sourceAvailable = sourceAvailable
        await writeFile(markerPath, `${JSON.stringify(existing, null, 2)}\n`, 'utf8')
      }
      return { path: existingProjectPath, sourcePath: resolvedSource, sourceAvailable }
    }
  }
  if (!legacy && await pathExists(container)) throw new Error('Astra Desktop 导入副本已存在，但来源不匹配。')
  if (options.allowCreate === false) return { path: path.join(container, 'project'), sourcePath: resolvedSource, sourceAvailable: false }

  await mkdir(destinationRoot, { recursive: true })
  const temporary = path.join(destinationRoot, `.${id}-${crypto.randomUUID()}`)
  let worktree: { source: string; target: string } | null = null
  let completedContainer = false
  let legacyBackup = ''
  try {
    let mode: WorkspaceMarker['mode'] = 'files'
    let projectPath = path.join(temporary, 'project')
    let cloneMethod: WorkspaceMarker['cloneMethod'] = 'copy'
    const gitRoot = sourceAvailable ? await gitWorktreeRoot(resolvedSource) : null
    if (gitRoot) {
      if (gitRoot === path.parse(gitRoot).root || gitRoot === codexHome
        || isInside(codexHome, gitRoot) && !isInside(managedWorktrees, gitRoot)
        || gitRoot === root || isInside(gitRoot, root)) {
        throw new Error('不能把 Codex 配置目录或系统根目录导入为工作区。')
      }
      mode = 'git'
      const repositoryPath = path.join(temporary, 'repository')
      projectPath = path.join(repositoryPath, path.relative(gitRoot, resolvedSource))
      const commit = legacy ? await gitHead(legacy.projectPath) : await gitHead(gitRoot)
      if (commit) {
        await execute('git', ['-C', gitRoot, 'cat-file', '-e', `${commit}^{commit}`], { timeout: 10_000 })
        await execute('git', ['-C', gitRoot, 'worktree', 'add', '--quiet', '--no-checkout', '--detach', repositoryPath, commit], { timeout: 120_000 })
        worktree = { source: gitRoot, target: repositoryPath }
        const gitFile = await readFile(path.join(repositoryPath, '.git'), 'utf8')
        await rm(path.join(repositoryPath, '.git'), { force: true })
        cloneMethod = await copyWorkingTree(gitRoot, repositoryPath, root)
        await rm(path.join(repositoryPath, '.git'), { recursive: true, force: true })
        await writeFile(path.join(repositoryPath, '.git'), gitFile, 'utf8')
        await execute('git', ['-C', repositoryPath, 'read-tree', commit], { timeout: 30_000 })
        if (legacy) {
          const legacyGitRoot = path.resolve(legacy.projectPath, path.relative(resolvedSource, gitRoot))
          await overlayLegacyWorkspace(legacyGitRoot, repositoryPath)
        }
      } else {
        if (legacy) {
          const legacyGitRoot = path.resolve(legacy.projectPath, path.relative(resolvedSource, gitRoot))
          cloneMethod = await copyWorkingTree(gitRoot, repositoryPath, root)
          await overlayLegacyWorkspace(legacyGitRoot, repositoryPath)
          await copyLegacyGitMetadata(gitRoot, legacyGitRoot, repositoryPath)
          await removeOrigin(repositoryPath).catch(() => undefined)
        } else {
          await cloneGitWorktree(gitRoot, repositoryPath)
          await removeOrigin(repositoryPath)
          const gitMetadata = path.join(repositoryPath, '.git')
          const preservedMetadata = path.join(temporary, '.git-metadata')
          await rename(gitMetadata, preservedMetadata)
          cloneMethod = await copyWorkingTree(gitRoot, repositoryPath, root)
          await rm(gitMetadata, { recursive: true, force: true })
          await rename(preservedMetadata, gitMetadata)
        }
      }
    } else {
      if (sourceAvailable) cloneMethod = await copyWorkingTree(resolvedSource, projectPath, root)
      else await mkdir(projectPath, { recursive: true })
      if (legacy) await overlayLegacyWorkspace(legacy.projectPath, projectPath)
    }
    const marker: WorkspaceMarker = {
      version: 2,
      sourcePath: resolvedSource,
      sourceAvailable,
      importedAt: new Date().toISOString(),
      mode,
      projectPath: path.relative(temporary, projectPath),
      layout: 'worktree',
      cloneMethod,
    }
    await writeFile(path.join(temporary, 'import.json'), `${JSON.stringify(marker, null, 2)}\n`, 'utf8')
    if (legacy) {
      legacyBackup = path.join(destinationRoot, `.${id}-legacy-${crypto.randomUUID()}`)
      await rename(container, legacyBackup)
    }
    await rename(temporary, container)
    completedContainer = true
    if (worktree) {
      const repairedPath = path.join(container, 'repository')
      await execute('git', ['-C', worktree.source, 'worktree', 'repair', repairedPath], { timeout: 30_000 })
      worktree.target = repairedPath
    }
    if (legacyBackup) await rm(legacyBackup, { recursive: true, force: true })
    return { path: path.join(container, marker.projectPath), sourcePath: resolvedSource, sourceAvailable }
  } catch (error) {
    if (worktree) {
      await execute('git', ['-C', worktree.source, 'worktree', 'remove', '--force', worktree.target], { timeout: 30_000 }).catch(() => undefined)
    }
    await makeWritableTree(temporary).catch(() => undefined)
    await rm(temporary, { recursive: true, force: true })
    if (completedContainer) {
      await makeWritableTree(container).catch(() => undefined)
      await rm(container, { recursive: true, force: true })
    }
    if (legacyBackup && await pathExists(legacyBackup)) await rename(legacyBackup, container)
    const completed = await readMarker(markerPath)
    if (completed?.sourcePath === resolvedSource) {
      const projectPath = path.resolve(container, completed.projectPath || 'project')
      if (isInside(container, projectPath)) {
        return { path: projectPath, sourcePath: resolvedSource, sourceAvailable: completed.sourceAvailable }
      }
    }
    throw error
  }
}

async function overlayLegacyWorkspace(source: string, target: string): Promise<void> {
  const args = ['-aL', '--checksum', '--delete', '--exclude=.git']
  for (const name of EXCLUDED_DIRECTORIES) args.push(`--exclude=${name}`)
  for (const name of EXCLUDED_RESULT_PATHS) args.push(`--exclude=${name}`)
  args.push(`${source}${path.sep}`, `${target}${path.sep}`)
  try {
    await execute('rsync', args, { timeout: 600_000, maxBuffer: 16 * 1024 * 1024 })
  } catch {
    await makeWritableTree(target)
    await execute('rsync', args, { timeout: 600_000, maxBuffer: 16 * 1024 * 1024 })
  }
}

async function copyLegacyGitMetadata(source: string, legacy: string, target: string): Promise<void> {
  const sourceMetadata = path.join(source, '.git')
  if (!(await lstat(sourceMetadata)).isDirectory()) throw new Error('无提交仓库的 Git 元数据无法独立复制。')
  const targetMetadata = path.join(target, '.git')
  await rm(targetMetadata, { recursive: true, force: true })
  try {
    await execute('cp', ['-cRL', sourceMetadata, targetMetadata], { timeout: 120_000 })
  } catch {
    await cp(sourceMetadata, targetMetadata, { recursive: true, dereference: true })
  }
  try {
    await execute('rsync', ['-aL', '--checksum', '--delete', `${path.join(legacy, '.git')}${path.sep}`, `${targetMetadata}${path.sep}`], { timeout: 600_000, maxBuffer: 16 * 1024 * 1024 })
  } catch {
    await makeWritableTree(targetMetadata)
    await execute('rsync', ['-aL', '--checksum', '--delete', `${path.join(legacy, '.git')}${path.sep}`, `${targetMetadata}${path.sep}`], { timeout: 600_000, maxBuffer: 16 * 1024 * 1024 })
  }
}

async function copyWorkingTree(source: string, target: string, astraRoot: string): Promise<'apfs' | 'copy'> {
  await mkdir(target, { recursive: true })
  try {
    await execute('cp', ['-cRL', `${source}${path.sep}.`, target], { timeout: 120_000 })
    await pruneExcluded(target)
    return 'apfs'
  } catch {
    await makeWritableTree(target).catch(() => undefined)
    for (const entry of await readdir(target)) {
      await rm(path.join(target, entry), { recursive: true, force: true })
    }
    await cp(source, target, {
      recursive: true,
      force: true,
      dereference: true,
      filter: (entry) => !isExcluded(source, entry) && !isInside(astraRoot, entry),
    })
    return 'copy'
  }
}

async function pruneExcluded(root: string, directory = root): Promise<void> {
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const entryPath = path.join(directory, entry.name)
    if (isExcluded(root, entryPath)) {
      await makeWritableTree(entryPath)
      await rm(entryPath, { recursive: true, force: true })
      continue
    }
    if (entry.isDirectory() && !entry.isSymbolicLink()) await pruneExcluded(root, entryPath)
  }
}

async function makeWritableTree(root: string): Promise<void> {
  await execute('chmod', ['-R', 'u+rwX', root], { timeout: 120_000 })
}

function isExcluded(root: string, source: string): boolean {
  const relative = path.relative(root, source)
  if (!relative) return false
  const segments = relative.split(path.sep)
  if (segments.includes('.git') || segments.some((segment) => EXCLUDED_DIRECTORIES.has(segment))) return true
  const normalized = segments.join('/')
  if (EXCLUDED_RESULT_PATHS.some((excluded) => normalized === excluded || normalized.startsWith(`${excluded}/`))) return true
  try {
    const entry = lstatSync(source)
    return !entry.isFile() && !entry.isDirectory() && !entry.isSymbolicLink()
  } catch {
    return false
  }
}

async function gitWorktreeRoot(source: string): Promise<string | null> {
  try {
    const { stdout } = await execute('git', ['-C', source, 'rev-parse', '--show-toplevel'], { timeout: 10_000 })
    return await realpath(stdout.trim())
  } catch {
    return null
  }
}

async function gitHead(source: string): Promise<string> {
  return execute('git', ['-C', source, 'rev-parse', '--verify', 'HEAD'], { timeout: 10_000 })
    .then(({ stdout }) => stdout.trim())
    .catch(() => '')
}

async function cloneGitWorktree(source: string, target: string): Promise<void> {
  const commit = await gitHead(source)
  if (!commit) {
    await execute('git', ['clone', '--quiet', '--no-hardlinks', source, target], { timeout: 120_000 })
    return
  }
  const branch = await execute('git', ['-C', source, 'symbolic-ref', '--quiet', '--short', 'HEAD'], { timeout: 10_000 })
    .then(({ stdout }) => stdout.trim())
    .catch(() => '')
  if (branch) {
    await execute('git', ['clone', '--quiet', '--no-hardlinks', '--branch', branch, source, target], { timeout: 120_000 })
    return
  }
  await execute('git', ['clone', '--quiet', '--no-hardlinks', source, target], { timeout: 120_000 })
  await execute('git', ['-C', target, 'checkout', '--quiet', '--detach', commit], { timeout: 30_000 })
}

async function removeOrigin(target: string): Promise<void> {
  await execute('git', ['-C', target, 'remote', 'remove', 'origin'], { timeout: 10_000 })
}

async function canonicalPath(filePath: string): Promise<string> {
  try {
    return await realpath(filePath)
  } catch {
    const parent = path.dirname(filePath)
    if (parent === filePath) return filePath
    return path.join(await canonicalPath(parent), path.basename(filePath))
  }
}

async function readMarker(filePath: string): Promise<WorkspaceMarker | null> {
  try {
    const marker = JSON.parse(await readFile(filePath, 'utf8')) as WorkspaceMarker
    return (marker.version === 1 || marker.version === 2) && typeof marker.sourcePath === 'string' ? marker : null
  } catch {
    return null
  }
}

async function pathExists(filePath: string): Promise<boolean> {
  try {
    await lstat(filePath)
    return true
  } catch {
    return false
  }
}

async function isWorkspaceSourceAvailable(directory: string): Promise<boolean> {
  if (!await isDirectory(directory)) return false
  return !(await Promise.all([os.tmpdir(), '/tmp'].map(canonicalPath))).includes(directory)
}

async function isDirectory(directory: string): Promise<boolean> {
  try {
    return (await stat(directory)).isDirectory()
  } catch {
    return false
  }
}

function isInside(root: string, target: string): boolean {
  const relative = path.relative(root, target)
  return Boolean(relative) && !relative.startsWith(`..${path.sep}`) && relative !== '..' && !path.isAbsolute(relative)
}
