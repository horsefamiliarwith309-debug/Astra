import { useCallback, useEffect, useMemo, useState } from 'react'
import { App as AntApp } from 'antd'
import { Alert, Button, Drawer, Empty, Input, Popconfirm, Select, Switch, Table, Tabs, Tag } from 'antd'
import {
  ApiOutlined,
  ArrowLeftOutlined,
  DeleteOutlined,
  EditOutlined,
  ReloadOutlined,
  SafetyOutlined,
} from '@ant-design/icons'
import type { CapabilityCenterSnapshot, DesktopSnapshot, McpScope, McpServerInfo, McpTestResult, PermissionMode, SkillInfo } from '@shared/types'
import { VISIBLE_PERMISSION_MODES } from '@shared/types'

type McpEditorState = {
  existing: McpServerInfo | null
  name: string
  scope: McpScope
  config: string
  enabled: boolean
}

const permissionOptions = VISIBLE_PERMISSION_MODES.map((mode) => ({ value: mode, label: permissionText(mode) }))
const defaultMcpConfig = '{\n  "command": "/absolute/path/to/mcp-server",\n  "args": []\n}'

function permissionText(mode: PermissionMode) {
  if (mode === 'prompt') return '每次询问'
  if (mode === 'auto') return '自动审批'
  return '跳过审批'
}

function serverKey(server: { name: string; scope: string }) {
  return `${server.scope}:${server.name}`
}

function formatTime(value: string) {
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? '时间未知' : date.toLocaleString('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })
}

function statusText(status: string) {
  if (status === 'completed' || status === 'success') return '成功'
  if (status === 'failed' || status === 'error') return '失败'
  if (status === 'running') return '运行中'
  return '未知'
}

function statusColor(status: string) {
  if (status === 'completed' || status === 'success') return 'success'
  if (status === 'failed' || status === 'error') return 'error'
  if (status === 'running') return 'processing'
  return 'default'
}

export function CapabilityCenter({
  snapshot,
  onBack,
  onRefreshSnapshot,
}: {
  snapshot: DesktopSnapshot
  onBack: () => void
  onRefreshSnapshot: () => Promise<unknown>
}) {
  const { message } = AntApp.useApp()
  const [capability, setCapability] = useState<CapabilityCenterSnapshot | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [busyKey, setBusyKey] = useState('')
  const [editor, setEditor] = useState<McpEditorState | null>(null)
  const [editorBusy, setEditorBusy] = useState(false)
  const [editorError, setEditorError] = useState('')
  const [permissionBusy, setPermissionBusy] = useState(false)
  const [expandedRows, setExpandedRows] = useState<string[]>([])

  const refresh = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      setCapability(await window.astraDesktop.getCapabilityCenter())
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void refresh()
  }, [refresh])

  const [testResults, setTestResults] = useState<Record<string, McpTestResult>>({})
  const mcpServers = capability?.mcpServers || []
  const enabledMcpCount = mcpServers.filter((server) => server.enabled).length
  const failedCallCount = (capability?.callLogs || []).filter((log) => log.status === 'failed').length

  const openEditor = useCallback((server?: McpServerInfo) => {
    setError('')
    setEditorError('')
    setEditor(server
      ? { existing: server, name: server.name, scope: server.scope, config: server.editableConfig, enabled: server.enabled }
      : { existing: null, name: '', scope: 'project', config: defaultMcpConfig, enabled: true })
  }, [])

  const saveEditor = useCallback(async () => {
    if (!editor || editorBusy || !editor.name.trim()) return
    setEditorBusy(true)
    setEditorError('')
    try {
      await window.astraDesktop.saveMcpServer({
        name: editor.name.trim(),
        scope: editor.scope,
        config: editor.config,
        enabled: editor.enabled,
      })
      setEditor(null)
      await refresh()
      message.success('MCP 配置已保存')
    } catch (cause) {
      setEditorError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setEditorBusy(false)
    }
  }, [editor, editorBusy, message, refresh])

  const toggleServer = useCallback(async (server: McpServerInfo, enabled: boolean) => {
    const key = serverKey(server)
    setBusyKey(key)
    setError('')
    try {
      const next = await window.astraDesktop.setMcpServerEnabled(server.name, server.scope, enabled)
      setCapability(next)
      await onRefreshSnapshot()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
      await refresh()
    } finally {
      setBusyKey('')
    }
  }, [onRefreshSnapshot, refresh])

  const testServer = useCallback(async (server: McpServerInfo) => {
    const key = serverKey(server)
    setBusyKey(key)
    setError('')
    setExpandedRows((current) => current.includes(key) ? current : [...current, key])
    try {
      const result = await window.astraDesktop.testMcpServer(server.name, server.scope)
      setTestResults((current) => ({ ...current, [key]: result }))
      setCapability(await window.astraDesktop.getCapabilityCenter())
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusyKey('')
    }
  }, [])

  const removeServer = useCallback(async (server: McpServerInfo) => {
    const key = serverKey(server)
    setBusyKey(key)
    setError('')
    try {
      await window.astraDesktop.removeMcpServer(server.name, server.scope)
      setTestResults((current) => {
        const next = { ...current }
        delete next[key]
        return next
      })
      await refresh()
      message.success('MCP 配置已移除')
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusyKey('')
    }
  }, [message, refresh])

  const changePermission = useCallback(async (permissionMode: PermissionMode) => {
    setPermissionBusy(true)
    try {
      await window.astraDesktop.updateSettings({ permissionMode })
      await Promise.all([onRefreshSnapshot(), refresh()])
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setPermissionBusy(false)
    }
  }, [onRefreshSnapshot, refresh])

  const loadErrors = useMemo(() => [
    capability?.mcpError ? `MCP：${capability.mcpError}` : '',
    capability?.skillError ? `Skill：${capability.skillError}` : '',
    capability?.auditError ? `权限日志：${capability.auditError}` : '',
  ].filter(Boolean), [capability])

  const mcpColumns = [
    {
      title: '连接器',
      dataIndex: 'name',
      key: 'name',
      render: (_value: string, server: McpServerInfo) => (
        <div className="capability-name-column">
          <strong>{server.name}</strong>
          <span>{server.scope === 'user' ? '用户级' : '项目级'} · {server.transport}</span>
        </div>
      ),
    },
    {
      title: '凭据',
      dataIndex: 'credentialsConfigured',
      key: 'credentialsConfigured',
      width: 110,
      render: (configured: boolean) => <Tag>{configured ? '已配置' : '未配置'}</Tag>,
    },
    {
      title: '加载',
      dataIndex: 'enabled',
      key: 'enabled',
      width: 110,
      render: (_value: boolean, server: McpServerInfo) => (
        <Switch
          checked={server.enabled}
          loading={busyKey === serverKey(server)}
          onChange={(checked) => void toggleServer(server, checked)}
          aria-label={`${server.enabled ? '停用' : '启用'} ${server.name}`}
        />
      ),
    },
    {
      title: '操作',
      key: 'actions',
      width: 168,
      render: (_value: unknown, server: McpServerInfo) => (
        <div className="capability-row-actions">
          <Button type="text" size="small" loading={busyKey === serverKey(server)} onClick={() => void testServer(server)}>工具/测试</Button>
          <Button type="text" size="small" icon={<EditOutlined />} aria-label={`编辑 ${server.name}`} onClick={() => openEditor(server)}>编辑</Button>
          <Popconfirm
            title={`移除 ${server.name}？`}
            description="只移除 MCP 配置，不删除已安装的软件。"
            okText="移除"
            cancelText="取消"
            okButtonProps={{ danger: true }}
            onConfirm={() => void removeServer(server)}
          >
            <Button type="text" size="small" danger icon={<DeleteOutlined />} aria-label={`移除 ${server.name}`} />
          </Popconfirm>
        </div>
      ),
    },
  ]

  const skillColumns = [
    { title: 'Skill', dataIndex: 'name', key: 'name', render: (value: string, skill: SkillInfo) => (
      <div className="capability-name-column">
        <strong>{value}</strong>
        <span>v{skill.version} · {skill.source}</span>
      </div>
    ) },
    { title: '状态', dataIndex: 'status', key: 'status', width: 90, render: (status: string) => <Tag>{status}</Tag> },
    { title: '能力入口', key: 'surface', width: 110, render: () => <Tag>单入口指令</Tag> },
    { title: '描述', dataIndex: 'description', key: 'description', ellipsis: true },
  ]

  const operationColumns = [
    { title: '时间', dataIndex: 'createdAt', key: 'createdAt', width: 96, render: formatTime },
    { title: '来源', dataIndex: 'source', key: 'source', width: 150, ellipsis: true },
    { title: '操作', dataIndex: 'action', key: 'action', width: 130 },
    { title: '状态', dataIndex: 'status', key: 'status', width: 82, render: (status: string) => <Tag color={statusColor(status)}>{statusText(status)}</Tag> },
    { title: '详情', dataIndex: 'detail', key: 'detail', ellipsis: true },
  ]

  const callLogColumns = [
    { title: '时间', dataIndex: 'startedAt', key: 'startedAt', width: 96, render: formatTime },
    { title: '来源', dataIndex: 'source', key: 'source', width: 130, ellipsis: true },
    { title: '工具', dataIndex: 'tool', key: 'tool', ellipsis: true },
    { title: '状态', dataIndex: 'status', key: 'status', width: 82, render: (status: string) => <Tag color={statusColor(status)}>{statusText(status)}</Tag> },
    { title: '失败原因', dataIndex: 'failureReason', key: 'failureReason', ellipsis: true },
    { title: '会话', dataIndex: 'conversationTitle', key: 'conversationTitle', ellipsis: true },
  ]

  const auditColumns = [
    { title: '时间', dataIndex: 'createdAt', key: 'createdAt', width: 110, render: formatTime },
    { title: '审批事件', dataIndex: 'summary', key: 'summary', ellipsis: true },
  ]

  return (
    <div className="capability-view">
      <header className="main-header import-header">
        <div className="header-title">
          <Button type="text" icon={<ArrowLeftOutlined />} aria-label="返回聊天" onClick={onBack} />
          <div><h1>能力中心</h1><div className="header-subtitle">Skill · MCP · 权限 · 日志</div></div>
        </div>
        <div className="header-actions">
          <Button icon={<ReloadOutlined />} loading={loading} onClick={() => void refresh()}>刷新</Button>
          <Button type="primary" icon={<ApiOutlined />} onClick={() => openEditor()}>添加 MCP</Button>
        </div>
      </header>
      <div className="capability-scroll">
        <div className="capability-content">
          <section className="capability-summary" aria-label="能力概览">
            <div><span>MCP</span><strong>{enabledMcpCount}/{mcpServers.length} 已加载</strong></div>
            <div><span>Skill</span><strong>{capability?.skills.length ?? 0} 个</strong></div>
            <div><span>导入插件</span><strong>{snapshot.codexImport?.plugins ?? 0} 个</strong></div>
            <div><span>失败调用</span><strong>{failedCallCount} 次</strong></div>
          </section>

          {(error || loadErrors.length > 0) && (
            <Alert
              className="capability-alert"
              type="error"
              showIcon
              title="部分能力信息读取失败"
              description={[error, ...loadErrors].filter(Boolean).join('\n')}
            />
          )}

          <Tabs
            defaultActiveKey="mcp"
            items={[
              {
                key: 'mcp',
                label: 'MCP',
                children: (
                  <section className="capability-panel">
                    <div className="capability-panel-heading">
                      <h2>通用 MCP</h2>
                      <span>配置在新建对话加载</span>
                    </div>
                    <Table<McpServerInfo>
                      rowKey={serverKey}
                      columns={mcpColumns}
                      dataSource={mcpServers}
                      loading={loading}
                      size="small"
                      pagination={false}
                      locale={{ emptyText: <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="暂无 MCP 连接器" /> }}
                      expandable={{
                        expandedRowKeys: expandedRows,
                        onExpandedRowsChange: (keys) => setExpandedRows(keys.map(String)),
                        expandedRowRender: (server) => {
                          const result = testResults[serverKey(server)]
                          if (!result) return <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="尚未读取工具清单" />
                          if (!result.ok) return <Alert type="error" showIcon title="连接失败" description={result.detail} />
                          return result.tools.length === 0
                            ? <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="连接成功，服务未声明工具" />
                            : (
                              <ul className="capability-tool-list">
                                {result.tools.map((tool) => (
                                  <li key={tool.name}>
                                    <strong>{tool.name}</strong>
                                    <span>{tool.description || '无描述'}</span>
                                  </li>
                                ))}
                              </ul>
                            )
                        },
                      }}
                    />
                  </section>
                ),
              },
              {
                key: 'skills',
                label: 'Skills',
                children: (
                  <section className="capability-panel">
                    <div className="capability-panel-heading">
                      <h2>Skills</h2>
                      <span>由 Astra CLI 声明</span>
                    </div>
                    <Table<SkillInfo>
                      rowKey="id"
                      columns={skillColumns}
                      dataSource={capability?.skills || []}
                      loading={loading}
                      size="small"
                      pagination={false}
                      locale={{ emptyText: <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="暂无可见 Skill" /> }}
                    />
                  </section>
                ),
              },
              {
                key: 'permissions',
                label: '权限与日志',
                children: (
                  <section className="capability-panel">
                    <div className="capability-panel-heading">
                      <h2>权限</h2>
                      <span>作用于新建 Astra 任务</span>
                    </div>
                    <div className="capability-permission">
                      <SafetyOutlined />
                      <Select<PermissionMode>
                        value={snapshot.settings.permissionMode}
                        options={permissionOptions}
                        loading={permissionBusy}
                        disabled={permissionBusy}
                        onChange={(value) => void changePermission(value)}
                        aria-label="全局工具权限"
                      />
                      {snapshot.settings.permissionMode === 'bypass' && <Tag color="warning">跳过审批</Tag>}
                    </div>
                    <Alert
                      className="capability-alert"
                      type="info"
                      showIcon
                      title="Skill、MCP 与内置工具共用全局审批策略"
                      description="MCP 停用后不会被新建对话加载；已导入插件仅保存在本机快照中，不会自动启用。"
                    />
                  </section>
                ),
              },
            ]}
          />

          <div className="capability-log-layout">
            <section className="capability-log-panel">
              <div className="capability-panel-heading">
                <h2>操作日志</h2>
                <span>{capability?.operationLogs.length ?? 0} 条</span>
              </div>
              <Table
                rowKey="id"
                size="small"
                columns={operationColumns}
                dataSource={capability?.operationLogs || []}
                loading={loading}
                pagination={{ pageSize: 5, hideOnSinglePage: true }}
                locale={{ emptyText: <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="暂无操作日志" /> }}
              />
            </section>
            <section className="capability-log-panel">
              <div className="capability-panel-heading">
                <h2>工具调用</h2>
                <span>{capability?.callLogs.length ?? 0} 条</span>
              </div>
              <Table
                rowKey="id"
                size="small"
                columns={callLogColumns}
                dataSource={capability?.callLogs || []}
                loading={loading}
                pagination={{ pageSize: 5, hideOnSinglePage: true }}
                locale={{ emptyText: <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="暂无工具调用" /> }}
              />
            </section>
          </div>

          <section className="capability-log-panel">
            <div className="capability-panel-heading">
              <h2>审批日志</h2>
              <span>{capability?.permissionAudit.length ?? 0} 条</span>
            </div>
            <Table
              rowKey="id"
              size="small"
              columns={auditColumns}
              dataSource={capability?.permissionAudit || []}
              loading={loading}
              pagination={{ pageSize: 5, hideOnSinglePage: true }}
              locale={{ emptyText: <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="暂无审批事件" /> }}
            />
          </section>
        </div>
      </div>

      <Drawer
        title={editor?.existing ? '更新 MCP 配置' : '添加 MCP 配置'}
        open={Boolean(editor)}
        onClose={() => !editorBusy && setEditor(null)}
        size={440}
        destroyOnHidden
        footer={
          <div className="capability-drawer-footer">
            <Button onClick={() => setEditor(null)} disabled={editorBusy}>取消</Button>
            <Button type="primary" loading={editorBusy} disabled={!editor?.name.trim() || !editor?.config.trim()} onClick={() => void saveEditor()}>保存</Button>
          </div>
        }
      >
        {editor && (
          <div className="capability-editor">
            {editorError && <Alert className="capability-alert" type="error" showIcon title="保存失败" description={editorError} />}
            <label>
              名称
              <Input
                value={editor.name}
                disabled={Boolean(editor.existing) || editorBusy}
                maxLength={64}
                onChange={(event) => setEditor({ ...editor, name: event.target.value })}
                aria-label="MCP 名称"
              />
            </label>
            <label>
              范围
              <Select<McpScope>
                value={editor.scope}
                disabled={Boolean(editor.existing) || editorBusy}
                options={[{ label: '项目级', value: 'project' }, { label: '用户级', value: 'user' }]}
                onChange={(scope) => setEditor({ ...editor, scope })}
                aria-label="MCP 配置范围"
              />
            </label>
            <div>
              <span>新建对话加载</span>
              <Switch checked={editor.enabled} disabled={editorBusy} onChange={(enabled) => setEditor({ ...editor, enabled })} aria-label="新建对话加载此 MCP" />
            </div>
            <label>
              JSON 配置
              <Input.TextArea
                value={editor.config}
                autoSize={{ minRows: 7, maxRows: 14 }}
                disabled={editorBusy}
                onChange={(event) => setEditor({ ...editor, config: event.target.value })}
                aria-label="MCP JSON 配置"
              />
            </label>
            <p>敏感字段使用占位符回填，保存后仅在列表中显示“已配置”。</p>
          </div>
        )}
      </Drawer>
    </div>
  )
}
