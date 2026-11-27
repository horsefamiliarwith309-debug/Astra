import { describe, expect, it } from 'vitest'
import { parseMcpServers } from '../src/main/mcp'

describe('MCP configuration parsing', () => {
  it('lists server names and transports without exposing connection settings', () => {
    const servers = parseMcpServers({
      mcpServers: {
        wechatide: { command: '/usr/local/bin/wechatide', args: ['mcp', '--token', 'secret'] },
        docs: { type: 'streamable_http', url: 'https://example.invalid/mcp', headers: { authorization: 'secret' } },
        events: { type: 'sse', url: 'https://example.invalid/events' },
      },
    }, 'user')
    expect(servers).toEqual([
      { name: 'wechatide', scope: 'user', transport: 'stdio' },
      { name: 'docs', scope: 'user', transport: 'http' },
      { name: 'events', scope: 'user', transport: 'sse' },
    ])
    expect(JSON.stringify(servers)).not.toContain('secret')
  })

  it('ignores malformed configuration', () => {
    expect(parseMcpServers(null, 'project')).toEqual([])
    expect(parseMcpServers({ mcpServers: [] }, 'project')).toEqual([])
    expect(parseMcpServers({ mcpServers: { broken: null } }, 'project')).toEqual([])
  })
})
