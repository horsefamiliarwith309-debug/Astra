import { cp, lstat, mkdir, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import type { CodexResourceActivation, ImportedAutomationInfo, ImportedPluginInfo } from '@shared/types'

type JsonRecord = Record<string, unknown>

interface ManagedSkills {
  version: 1
  targets: Record<string, string>
}

interface ManagedMcpServers {
  version: 1
  names: string[]
}

interface ResourceInventory {
  plugins: ImportedPluginInfo[]
  automations: ImportedAutomationInfo[]
  activation?: CodexResourceActivation
}

const TEXT_FILE_EXTENSIONS = new Set(['.md', '.txt', '.json', '.jsonc', '.toml', '.yaml', '.yml', '.js', '.mjs', '.cjs', '.ts', '.tsx', '.py', '.sh', '.zsh', '.xml', '.html', '.css'])

function isRecord(value: unknown): value is JsonRecord {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

async function readJson(filePath: string): Promise<unknown> {
  try {
    return JSON.parse(await readFile(filePath, 'utf8')) as unknown
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
    throw error
  }
}

async function writeJson(filePath: string, value: unknown): Promise<void> {
  await mkdir(path.dirname(filePath), { recursive: true })
  const temporary = `${filePath}.tmp-${crypto.randomUUID()}`
  await writeFile(temporary, `${JSON.stringify(value, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 })
  await rename(temporary, filePath)
}

async function exists(filePath: string): Promise<boolean> {
  try {
    await lstat(filePath)
    return true
  } catch {
    return false
  }
}

export function astraUserStateRoot(): string {
  return process.env.ASTRA_LOCAL_STATE_ROOT?.trim() || path.join(os.homedir(), '.astra')
}

function stringRecord(value: unknown): Record<string, string> {
  if (!isRecord(value)) return {}
  return Object.fromEntries(Object.entries(value).flatMap(([key, item]) => typeof item === 'string' ? [[key, item]] : []))
}

function containsRedacted(value: unknown): boolean {
  if (typeof value === 'string') return value.includes('<redacted>')
  if (Array.isArray(value)) return value.some(containsRedacted)
  if (isRecord(value)) return Object.values(value).some(containsRedacted)
  return false
}

function convertMcpServer(value: unknown): JsonRecord | null {
  if (!isRecord(value)) return null
  if (typeof value.command === 'string' && value.command.trim()) {
    return {
      command: value.command,
      ...(Array.isArray(value.args) ? { args: value.args.filter((item): item is string => typeof item === 'string') } : {}),
      ...(isRecord(value.env) ? { env: stringRecord(value.env) } : {}),
      ...(value.disabled === true ? { disabled: true } : {}),
    }
  }
  if (typeof value.url === 'string' && value.url.trim()) {
    return {
      url: value.url,
      ...(typeof value.type === 'string' ? { type: value.type } : {}),
      ...(isRecord(value.headers) ? { headers: stringRecord(value.headers) } : {}),
      ...(typeof value.auth_token === 'string' ? { auth_token: value.auth_token } : {}),
      ...(value.disabled === true ? { disabled: true } : {}),
    }
  }
  return null
}

function pluginCompatibility(id: string): Pick<ImportedPluginInfo, 'status' | 'detail'> {
  if (/browser/i.test(id)) return { status: 'builtin_equivalent', detail: 'Astra Desktop 已内置浏览器读取、点击、输入、截图与下载能力。' }
  if (/computer-use|app-tools/i.test(id)) return { status: 'builtin_equivalent', detail: 'Astra Desktop 已内置 macOS 桌面自动化与人工接管能力。' }
  return { status: 'unsupported', detail: 'Codex 内置插件依赖其专有运行时，Astra CLI 没有插件加载器，无法无损迁移。' }
}

async function rewriteSkillPaths(root: string, replacements: Array<[string, string]>): Promise<void> {
  const entries = await readdir(root, { withFileTypes: true }).catch(() => [])
  for (const entry of entries) {
    const filePath = path.join(root, entry.name)
    if (entry.isDirectory()) {
      await rewriteSkillPaths(filePath, replacements)
      continue
    }
    if (!entry.isFile() || !TEXT_FILE_EXTENSIONS.has(path.extname(entry.name).toLowerCase())) continue
    let text: string
    try {
      text = await readFile(filePath, 'utf8')
    } catch {
      continue
    }
    if (text.includes('\u0000')) continue
    let next = text
    for (const [from, to] of replacements) {
      if (from && from !== to) next = next.split(from).join(to)
    }
    if (next !== text) await writeFile(filePath, next, 'utf8')
  }
}

async function activateSkills(snapshotRoot: string, codexHome: string, stateRoot: string): Promise<CodexResourceActivation['skills']> {
  const sourceRoot = path.join(snapshotRoot, 'skills')
  const targetRoot = path.join(stateRoot, 'skills')
  const manifestPath = path.join(stateRoot, 'codex-imported-skills.json')
  const stored = await readJson(manifestPath)
  const managed: ManagedSkills = isRecord(stored) && stored.version === 1 && isRecord(stored.targets)
    ? { version: 1, targets: Object.fromEntries(Object.entries(stored.targets).filter((entry): entry is [string, string] => typeof entry[1] === 'string')) }
    : { version: 1, targets: {} }
  const sourceEntries = await readdir(sourceRoot, { withFileTypes: true }).catch(() => [])
  const sourceNames = new Set(sourceEntries.filter((entry) => entry.isDirectory()).map((entry) => entry.name))
  const conflicts: string[] = []
  let activated = 0
  for (const entry of sourceEntries) {
    if (!entry.isDirectory() || !await exists(path.join(sourceRoot, entry.name, 'SKILL.md'))) continue
    const target = path.join(targetRoot, entry.name)
    if (await exists(target) && !managed.targets[entry.name]) {
      conflicts.push(entry.name)
      continue
    }
    await rm(target, { recursive: true, force: true })
    await cp(path.join(sourceRoot, entry.name), target, { recursive: true })
    await rewriteSkillPaths(target, [
      [codexHome, snapshotRoot],
      ['~/.codex', snapshotRoot],
      ['$CODEX_HOME', snapshotRoot],
      ['${CODEX_HOME}', snapshotRoot],
    ])
    managed.targets[entry.name] = entry.name
    activated += 1
  }
  for (const targetName of Object.keys(managed.targets)) {
    if (sourceNames.has(targetName)) continue
    await rm(path.join(targetRoot, targetName), { recursive: true, force: true })
    delete managed.targets[targetName]
  }
  await writeJson(manifestPath, managed)
  return { total: sourceEntries.filter((entry) => entry.isDirectory()).length, activated, conflicts }
}

async function activateMcpServers(snapshotRoot: string, stateRoot: string): Promise<CodexResourceActivation['mcpServers']> {
  const snapshot = await readJson(path.join(snapshotRoot, 'mcp-servers.json'))
  const servers = isRecord(snapshot) && isRecord(snapshot.servers) ? snapshot.servers : {}
  const configPath = path.join(stateRoot, 'mcp.json')
  const manifestPath = path.join(stateRoot, 'codex-imported-mcp.json')
  const storedConfig = await readJson(configPath)
  const config: JsonRecord = isRecord(storedConfig) ? storedConfig : {}
  const currentServers = isRecord(config.mcpServers) ? config.mcpServers : {}
  const storedManaged = await readJson(manifestPath)
  const managedNames = new Set(isRecord(storedManaged) && Array.isArray(storedManaged.names)
    ? storedManaged.names.filter((name): name is string => typeof name === 'string')
    : [])
  const pending: string[] = []
  const conflicts: string[] = []
  let activated = 0
  for (const [name, raw] of Object.entries(servers)) {
    const converted = convertMcpServer(raw)
    const codexRuntimeCommand = isRecord(raw) && typeof raw.command === 'string' && /ChatGPT\.app|Codex\.app|\.codex[\\/]/i.test(raw.command)
    const needsConfiguration = !converted || containsRedacted(raw) || codexRuntimeCommand
    if (await exists(configPath) && Object.hasOwn(currentServers, name) && !managedNames.has(name)) {
      conflicts.push(name)
      continue
    }
    if (!converted) {
      pending.push(name)
      continue
    }
    if (needsConfiguration) converted.disabled = true
    currentServers[name] = converted
    managedNames.add(name)
    if (needsConfiguration) pending.push(name)
    else activated += 1
  }
  config.mcpServers = currentServers
  await writeJson(configPath, config)
  await writeJson(manifestPath, { version: 1, names: [...managedNames].sort() } satisfies ManagedMcpServers)
  return { total: Object.keys(servers).length, activated, pending, conflicts }
}

export async function activateImportedResources(snapshotRoot: string, codexHome: string): Promise<CodexResourceActivation> {
  const stateRoot = astraUserStateRoot()
  const [skills, mcpServers, inventory] = await Promise.all([
    activateSkills(snapshotRoot, codexHome, stateRoot),
    activateMcpServers(snapshotRoot, stateRoot),
    readImportedResourceInventory(snapshotRoot),
  ])
  const builtinEquivalent = inventory.plugins.filter((plugin) => plugin.status === 'builtin_equivalent').length
  const warnings = [
    ...skills.conflicts.map((name) => `Skill ${name} 已存在，保留原版本。`),
    ...mcpServers.conflicts.map((name) => `MCP ${name} 已存在，保留原配置。`),
    ...mcpServers.pending.map((name) => `MCP ${name} 需要补充凭据或改用 Astra 可用的启动命令。`),
    ...(inventory.plugins.some((plugin) => plugin.status === 'unsupported') ? ['部分 Codex 内置插件依赖专有运行时，无法迁移。'] : []),
    ...(inventory.automations.length > 0 ? ['Codex 定时任务依赖其调度器，Astra Desktop 当前仅保留提示词与计划。'] : []),
  ]
  const activation: CodexResourceActivation = {
    skills,
    mcpServers,
    plugins: { total: inventory.plugins.length, builtinEquivalent, unsupported: inventory.plugins.length - builtinEquivalent },
    automations: { total: inventory.automations.length, schedulable: 0 },
    warnings,
  }
  await writeJson(path.join(snapshotRoot, 'resources.json'), activation)
  return activation
}

export async function ensureImportedResourcesActivated(snapshotRoot: string, codexHome: string): Promise<void> {
  if (!await exists(path.join(snapshotRoot, 'skills'))) return
  if (await exists(path.join(snapshotRoot, 'resources.json'))) return
  await activateImportedResources(snapshotRoot, codexHome)
}

export async function importCodexWorkspaceSkills(sourcePath: string, destinationPath: string, snapshotRoot: string): Promise<void> {
  const markerPath = path.join(destinationPath, '.astra', 'codex-skills-import.json')
  if (await exists(markerPath)) return
  const codexHome = path.resolve(process.env.CODEX_HOME || path.join(os.homedir(), '.codex'))
  let imported = 0
  const conflicts: string[] = []
  for (const relativeRoot of ['.agents/skills', '.codex/skills']) {
    const sourceRoot = path.join(sourcePath, relativeRoot)
    for (const entry of await readdir(sourceRoot, { withFileTypes: true }).catch(() => [])) {
      if (!entry.isDirectory() || !await exists(path.join(sourceRoot, entry.name, 'SKILL.md'))) continue
      const target = path.join(destinationPath, '.astra', 'skills', entry.name)
      if (await exists(target)) {
        conflicts.push(entry.name)
        continue
      }
      await mkdir(path.dirname(target), { recursive: true })
      await cp(path.join(sourceRoot, entry.name), target, { recursive: true })
      await rewriteSkillPaths(target, [
        [codexHome, snapshotRoot],
        ['~/.codex', snapshotRoot],
        ['$CODEX_HOME', snapshotRoot],
        ['${CODEX_HOME}', snapshotRoot],
      ])
      imported += 1
    }
  }
  await writeJson(markerPath, { version: 1, importedAt: new Date().toISOString(), imported, conflicts })
}

export async function readImportedResourceInventory(snapshotRoot: string): Promise<ResourceInventory> {
  const [pluginSnapshot, automationEntries, activation] = await Promise.all([
    readJson(path.join(snapshotRoot, 'plugin-config.json')),
    readdir(path.join(snapshotRoot, 'automations'), { withFileTypes: true }).catch(() => []),
    readJson(path.join(snapshotRoot, 'resources.json')),
  ])
  const pluginConfig = isRecord(pluginSnapshot) && isRecord(pluginSnapshot.plugins) ? pluginSnapshot.plugins : {}
  const plugins = Object.entries(pluginConfig).map(([id, value]) => ({
    id,
    enabled: !isRecord(value) || value.enabled !== false,
    ...pluginCompatibility(id),
  }))
  const automations: ImportedAutomationInfo[] = []
  for (const entry of automationEntries) {
    if (!entry.isFile() || !entry.name.endsWith('.json')) continue
    const automation = await readJson(path.join(snapshotRoot, 'automations', entry.name))
    if (!isRecord(automation)) continue
    const id = typeof automation.id === 'string' ? automation.id : entry.name.replace(/\.json$/i, '')
    const name = typeof automation.name === 'string' ? automation.name : id
    automations.push({
      id,
      name,
      schedule: typeof automation.rrule === 'string' ? automation.rrule : '未设置计划',
      sourceStatus: typeof automation.status === 'string' ? automation.status : '未知',
      detail: '提示词与计划已保留；Astra CLI 当前没有定时调度器，不会自动执行。',
    })
  }
  return {
    plugins,
    automations,
    ...(isRecord(activation) ? { activation: activation as unknown as CodexResourceActivation } : {}),
  }
}
