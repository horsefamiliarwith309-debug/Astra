import { constants } from 'node:fs'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { access, chmod, mkdir, readFile, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import type { ExternalCapabilities, McpServerInfo, McpTestResult } from '@shared/types'
import { runCli } from './cli'

const execute = promisify(execFile)
const KEYCHAIN_SERVICE = 'local.matrixorigin.astra-desktop.wechatide-mcp'
const KEYCHAIN_ACCOUNT = 'mcp-token'

function shellQuote(value: string): string {
  return `'${value.replaceAll("'", `'\\''`)}'`
}

function userMcpConfigPath(home = os.homedir()): string {
  const stateRoot = process.env.ASTRA_LOCAL_STATE_ROOT
  return stateRoot ? path.join(stateRoot, 'mcp.json') : path.join(home, '.astra', 'mcp.json')
}

function transportFor(config: Record<string, unknown>): McpServerInfo['transport'] {
  if (typeof config.command === 'string') return 'stdio'
  if (config.type === 'sse') return 'sse'
  if (config.type === 'ws') return 'ws'
  return 'http'
}

export function parseMcpServers(raw: unknown, scope: McpServerInfo['scope']): McpServerInfo[] {
  if (!raw || typeof raw !== 'object') return []
  const servers = (raw as { mcpServers?: unknown }).mcpServers
  if (!servers || typeof servers !== 'object' || Array.isArray(servers)) return []
  return Object.entries(servers).flatMap(([name, value]) => {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return []
    return [{ name, scope, transport: transportFor(value as Record<string, unknown>) }]
  })
}

async function readJson(filePath: string): Promise<unknown> {
  try {
    return JSON.parse(await readFile(filePath, 'utf8')) as unknown
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
    throw error
  }
}

export async function readMcpServers(workspacePath: string): Promise<McpServerInfo[]> {
  const [user, project] = await Promise.all([
    readJson(userMcpConfigPath()),
    readJson(path.join(workspacePath, '.astra', 'mcp.json')),
  ])
  return [...parseMcpServers(project, 'project'), ...parseMcpServers(user, 'user')]
    .sort((a, b) => a.name.localeCompare(b.name, 'zh-CN'))
}

export async function findCommand(command: string): Promise<string | undefined> {
  const candidates = [
    ...(process.env.PATH || '').split(path.delimiter).filter(Boolean).map((directory) => path.join(directory, command)),
    `/usr/local/bin/${command}`,
    `/opt/homebrew/bin/${command}`,
  ]
  for (const candidate of new Set(candidates)) {
    try {
      await access(candidate, constants.X_OK)
      return candidate
    } catch {
      continue
    }
  }
  return undefined
}

export async function getExternalCapabilities(workspacePath: string): Promise<ExternalCapabilities> {
  const [wechatIde, mcpServers] = await Promise.all([
    findCommand('wechatide'),
    readMcpServers(workspacePath),
  ])
  return {
    shell: true,
    fileEditing: true,
    browserControl: true,
    guiAutomation: process.platform === 'darwin',
    wechatCli: Boolean(wechatIde),
    wechatMcp: Boolean(wechatIde) && mcpServers.some((server) => server.name === 'wechatide'),
    mcpServers,
  }
}

export async function configureWechatMcp(
  executable: string,
  workspacePath: string,
  userDataPath: string,
  token: string,
): Promise<ExternalCapabilities> {
  const normalized = token.trim()
  if (!normalized) throw new Error('请输入微信开发者工具 MCP Token。')
  if (normalized.length > 4096) throw new Error('MCP Token 长度无效。')
  const wechatIde = await findCommand('wechatide')
  if (!wechatIde) throw new Error('未找到 wechatide，请先安装或修复微信开发者工具 CLI。')
  await execute('/usr/bin/security', [
    'add-generic-password', '-U',
    '-s', KEYCHAIN_SERVICE,
    '-a', KEYCHAIN_ACCOUNT,
    '-w', normalized,
  ])
  const bin = path.join(userDataPath, 'bin')
  await mkdir(bin, { recursive: true, mode: 0o700 })
  const wrapperPath = path.join(bin, 'wechatide-mcp')
  const wrapper = [
    '#!/bin/sh',
    'set -eu',
    `token=$(/usr/bin/security find-generic-password -s ${shellQuote(KEYCHAIN_SERVICE)} -a ${shellQuote(KEYCHAIN_ACCOUNT)} -w)`,
    `exec ${shellQuote(wechatIde)} mcp --token "$token"`,
    '',
  ].join('\n')
  await writeFile(wrapperPath, wrapper, { encoding: 'utf8', mode: 0o700 })
  await chmod(wrapperPath, 0o700)
  const config = JSON.stringify({ command: wrapperPath, args: [] })
  await runCli(executable, ['mcp', 'add-json', 'wechatide', config, '-s', 'user'], workspacePath)
  return getExternalCapabilities(workspacePath)
}

export async function testMcpServer(
  executable: string,
  workspacePath: string,
  name: string,
  scope: McpServerInfo['scope'],
): Promise<McpTestResult> {
  try {
    const { stdout, stderr } = await runCli(executable, ['mcp', 'test', name, '-s', scope], workspacePath, 30_000)
    const detail = [stdout, stderr].filter(Boolean).join('\n').trim().slice(0, 4000)
    return { ok: true, detail: detail || '连接成功。', tools: [] }
  } catch (error) {
    const stderr = typeof error === 'object' && error !== null && 'stderr' in error
      ? String((error as { stderr: unknown }).stderr)
      : ''
    const detail = (stderr.trim() || (error instanceof Error ? error.message : '连接失败。')).slice(0, 1000)
    return { ok: false, detail, tools: [] }
  }
}

export async function removeMcpServer(
  executable: string,
  workspacePath: string,
  name: string,
  scope: McpServerInfo['scope'],
): Promise<ExternalCapabilities> {
  await runCli(executable, ['mcp', 'remove', name, '-s', scope], workspacePath)
  return getExternalCapabilities(workspacePath)
}
