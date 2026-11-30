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
  'astra-desktop-worktrees', 'out', 'release',
])

type WorkspaceMarker = {
  version: 1
  sourcePath: string
  sourceAvailable: boolean
  importedAt: string
  mode: 'git' | 'files'
  projectPath: string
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

const workspaceImports = new Map<string, Promise<CodexWorkspaceCopy>>()

export async function copyCodexWorkspace(sourcePath: string): Promise<CodexWorkspaceCopy> {
  const key = await canonicalPath(path.resolve(sourcePath))
  const active = workspaceImports.get(key)
  if (active) return active
  const pending = copyCodexWorkspaceUnlocked(sourcePath).finally(() => {
    if (workspaceImports.get(key) === pending) workspaceImports.delete(key)
  })
  workspaceImports.set(key, pending)
  return pending
}

async function copyCodexWorkspaceUnlocked(sourcePath: string): Promise<CodexWorkspaceCopy> {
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
  if (existing?.sourcePath === resolvedSource) {
    const relativeProjectPath = existing.projectPath || 'project'
    const existingProjectPath = path.resolve(container, relativeProjectPath)
    if (!isInside(container, existingProjectPath)) throw new Error('Astra Desktop 导入副本标记无效。')
    const sourceAvailable = await isWorkspaceSourceAvailable(requested)
    if (existing.sourceAvailable !== sourceAvailable) {
      existing.sourceAvailable = sourceAvailable
      await writeFile(markerPath, `${JSON.stringify(existing, null, 2)}\n`, 'utf8')
    }
    return { path: existingProjectPath, sourcePath: resolvedSource, sourceAvailable }
  }
  if (await pathExists(container)) throw new Error('Astra Desktop 导入副本已存在，但来源不匹配。')

  await mkdir(destinationRoot, { recursive: true })
  const temporary = path.join(destinationRoot, `.${id}-${crypto.randomUUID()}`)
  try {
    let mode: WorkspaceMarker['mode'] = 'files'
    let projectPath = path.join(temporary, 'project')
    let copyRoot = resolvedSource
    const gitRoot = sourceAvailable ? await gitWorktreeRoot(resolvedSource) : null
    if (gitRoot) {
      if (gitRoot === path.parse(gitRoot).root || gitRoot === codexHome
        || isInside(codexHome, gitRoot) && !isInside(managedWorktrees, gitRoot)
        || gitRoot === root || isInside(gitRoot, root)) {
        throw new Error('不能把 Codex 配置目录或系统根目录导入为工作区。')
      }
      mode = 'git'
      const repositoryPath = path.join(temporary, 'repository')
      await mkdir(repositoryPath, { recursive: true })
      await cloneGitWorktree(gitRoot, repositoryPath)
      await removeOrigin(repositoryPath)
      for (const entry of await readdir(repositoryPath)) {
        if (entry !== '.git') await rm(path.join(repositoryPath, entry), { recursive: true, force: true })
      }
      copyRoot = gitRoot
      projectPath = path.join(repositoryPath, path.relative(gitRoot, resolvedSource))
      await mkdir(projectPath, { recursive: true })
    } else {
      await mkdir(projectPath, { recursive: true })
    }
    if (sourceAvailable) {
      await cp(copyRoot, mode === 'git' ? path.join(temporary, 'repository') : projectPath, {
        recursive: true,
        force: true,
        dereference: true,
        filter: (source) => !isExcluded(copyRoot, source) && !isInside(root, source),
      })
    }
    const marker: WorkspaceMarker = {
      version: 1,
      sourcePath: resolvedSource,
      sourceAvailable,
      importedAt: new Date().toISOString(),
      mode,
      projectPath: path.relative(temporary, projectPath),
    }
    await writeFile(path.join(temporary, 'import.json'), `${JSON.stringify(marker, null, 2)}\n`, 'utf8')
    await rename(temporary, container)
    return { path: path.join(container, marker.projectPath), sourcePath: resolvedSource, sourceAvailable }
  } catch (error) {
    await rm(temporary, { recursive: true, force: true })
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

function isExcluded(root: string, source: string): boolean {
  const relative = path.relative(root, source)
  if (!relative) return false
  const segments = relative.split(path.sep)
  if (segments.includes('.git') || segments.some((segment) => EXCLUDED_DIRECTORIES.has(segment))) return true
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

async function cloneGitWorktree(source: string, target: string): Promise<void> {
  const commit = await execute('git', ['-C', source, 'rev-parse', '--verify', 'HEAD'], { timeout: 10_000 })
    .then(({ stdout }) => stdout.trim())
    .catch(() => '')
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
    return marker.version === 1 && typeof marker.sourcePath === 'string' ? marker : null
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
