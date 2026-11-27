import { useEffect, useState } from 'react'
import { App as AntApp, Button, Tooltip } from 'antd'
import {
  BranchesOutlined,
  BulbOutlined,
  CheckCircleFilled,
  CheckOutlined,
  CloseCircleFilled,
  CodeOutlined,
  CopyOutlined,
  DownOutlined,
  EditOutlined,
  FileTextOutlined,
  FolderOpenOutlined,
  GlobalOutlined,
  LoadingOutlined,
  MessageOutlined,
  RedoOutlined,
  RightOutlined,
  RobotOutlined,
  SearchOutlined,
  ToolOutlined,
} from '@ant-design/icons'
import { AstraMark } from './AstraMark'
import { MarkdownContent } from './MarkdownContent'
import type { ChatMessage, RunStep } from '@shared/types'
import { formatFileSize } from '@shared/files'
import type { LinkAction, LinkActionContext } from './links'

function ToolRow({ name, description, status, durationMs }: ChatMessage['tools'][number]) {
  const [expanded, setExpanded] = useState(false)
  return (
    <div className={`tool-row tool-${status}`}>
      <button className="tool-summary" type="button" onClick={() => setExpanded(!expanded)} aria-expanded={expanded}>
        <span className="tool-chevron">{expanded ? <DownOutlined /> : <RightOutlined />}</span>
        <span className="tool-indicator" />
        <span className="tool-name">{name}</span>
        <span className="tool-description">{description || status}</span>
        <span className="tool-state">{status === 'running' ? '运行中' : status === 'completed' ? '已完成' : '失败'}</span>
        {durationMs !== undefined && <span className="tool-duration">{durationMs} ms</span>}
      </button>
      {expanded && (
        <div className="tool-detail">
          <div>工具：{name}</div>
          <div>状态：{status}</div>
          {description && <div>说明：{description}</div>}
        </div>
      )}
    </div>
  )
}

function formatDuration(durationMs: number): string {
  const seconds = Math.max(0, Math.floor(durationMs / 1000))
  if (seconds < 60) return `${seconds} 秒`
  const minutes = Math.floor(seconds / 60)
  return minutes < 60 ? `${minutes} 分 ${seconds % 60} 秒` : `${Math.floor(minutes / 60)} 小时 ${minutes % 60} 分`
}

function StepIcon({ step }: { step: RunStep }) {
  if (step.status === 'running') return <LoadingOutlined className="run-step-status running" spin />
  if (step.status === 'failed') return <CloseCircleFilled className="run-step-status failed" />
  const icons = {
    thinking: <BulbOutlined />,
    read: <FileTextOutlined />,
    search: <SearchOutlined />,
    command: <CodeOutlined />,
    edit: <EditOutlined />,
    web: <GlobalOutlined />,
    tool: <ToolOutlined />,
    message: <MessageOutlined />,
    subagent: <RobotOutlined />,
  }
  return <span className="run-step-kind">{icons[step.kind]}</span>
}

function SubagentStep({ step, onOpen }: { step: RunStep; onOpen?: (conversationId: string) => void }) {
  const conversationId = step.subagentConversationId
  const status = step.status === 'running' ? '运行中' : step.status === 'failed' ? '失败' : '已完成'
  return (
    <button
      className={`run-step subagent-step subagent-${step.status}`}
      type="button"
      disabled={!conversationId || !onOpen}
      onClick={() => conversationId && onOpen?.(conversationId)}
      aria-label={`查看子智能体对话：${step.detail || step.title}`}
    >
      <StepIcon step={step} />
      <span className="run-step-copy">
        <span className="run-step-title">{step.title}{step.durationMs !== undefined && step.status !== 'running' && <span>{formatDuration(step.durationMs)}</span>}</span>
        {step.detail && <span className="run-step-detail" title={step.detail}>{step.detail}</span>}
      </span>
      <span className="subagent-step-state">{status}</span>
      {conversationId && onOpen && <RightOutlined className="subagent-step-open" />}
    </button>
  )
}

function RunSteps({ steps, streaming, onOpenSubagent }: { steps: NonNullable<ChatMessage['steps']>; streaming: boolean; onOpenSubagent?: (conversationId: string) => void }) {
  const [expanded, setExpanded] = useState(true)
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!streaming) return
    const timer = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [streaming])
  if (steps.length === 0) return null
  const completed = steps.filter((step) => step.status === 'completed').length
  const failed = steps.filter((step) => step.status === 'failed').length
  const running = steps.some((step) => step.status === 'running')
  const startedAt = Math.min(...steps.map((step) => new Date(step.startedAt).getTime()))
  const endedAt = streaming ? now : Math.max(...steps.map((step) => new Date(step.completedAt || step.startedAt).getTime()))
  const editedFiles = new Set(steps.filter((step) => step.kind === 'edit' && step.status === 'completed').map((step) => step.detail || step.id)).size
  const current = [...steps].reverse().find((step) => step.status === 'running')
  return (
    <div className={`run-steps ${streaming ? 'is-running' : ''}`}>
      <button className="run-steps-header" type="button" onClick={() => setExpanded(!expanded)} aria-expanded={expanded}>
        <span className="run-steps-chevron">{expanded ? <DownOutlined /> : <RightOutlined />}</span>
        {running ? <LoadingOutlined className="run-steps-spinner" spin /> : failed > 0 ? <CloseCircleFilled className="run-steps-failed" /> : <CheckCircleFilled className="run-steps-done" />}
        <strong>{running ? `正在执行 · ${formatDuration(endedAt - startedAt)}` : failed > 0 ? `执行结束 · ${failed} 个步骤失败` : `执行完成 · ${formatDuration(endedAt - startedAt)}`}</strong>
        <span className="run-steps-count">步骤 {completed}/{steps.length}</span>
      </button>
      {expanded && (
        <div className="run-steps-body">
          {steps.map((step) => step.kind === 'subagent' ? (
            <SubagentStep key={step.id} step={step} onOpen={onOpenSubagent} />
          ) : (
            <div className={`run-step run-step-${step.status}`} key={step.id}>
              <StepIcon step={step} />
              <div className="run-step-copy">
                <div className="run-step-title">{step.title}{step.durationMs !== undefined && step.status !== 'running' && <span>{formatDuration(step.durationMs)}</span>}</div>
                {step.detail && <div className="run-step-detail" title={step.detail}>{step.detail}</div>}
              </div>
            </div>
          ))}
          {streaming && <div className="run-step-current"><span /><span /><span />{current ? `正在${current.title}…` : '正在分析…'}</div>}
        </div>
      )}
      {(editedFiles > 0 || steps.length > 0) && (
        <div className="run-steps-footer">
          <span>步骤 {completed}/{steps.length}</span>
          {editedFiles > 0 && <span>{editedFiles} 个文件已修改</span>}
        </div>
      )}
    </div>
  )
}

type MessageActionHandlers = {
  onEditMessage?: (message: ChatMessage) => void
  onRegenerateMessage?: (message: ChatMessage) => void
  onBranchMessage?: (message: ChatMessage) => void
  canRetry?: boolean
}

function MessageActions({ text, message, handlers }: { text: string; message: ChatMessage; handlers: MessageActionHandlers }) {
  const [copied, setCopied] = useState(false)
  const canRetry = handlers.canRetry !== false && message.status !== 'streaming'
  const copy = (
    <Tooltip title={copied ? '已复制' : '复制'}>
      <Button
        type="text"
        size="small"
        className="message-copy"
        aria-label={message.role === 'user' ? '复制消息' : '复制回答'}
        icon={copied ? <CheckOutlined /> : <CopyOutlined />}
        onClick={async () => {
          await navigator.clipboard.writeText(text)
          setCopied(true)
          setTimeout(() => setCopied(false), 1600)
        }}
      />
    </Tooltip>
  )
  if (message.role === 'user') {
    return (
      <div className="user-message-actions">
        {canRetry && (
          <>
            <Tooltip title="编辑并重发"><Button type="text" size="small" className="message-action" aria-label="编辑并重发" icon={<EditOutlined />} disabled={!handlers.onEditMessage} onClick={() => handlers.onEditMessage?.(message)} /></Tooltip>
            <Tooltip title="从此消息创建分支"><Button type="text" size="small" className="message-action" aria-label="从此消息创建分支" icon={<BranchesOutlined />} disabled={!handlers.onBranchMessage} onClick={() => handlers.onBranchMessage?.(message)} /></Tooltip>
          </>
        )}
        {copy}
      </div>
    )
  }
  return (
    <div className="assistant-message-actions">
      {canRetry && (
        <>
          <Tooltip title="重新生成"><Button type="text" size="small" className="message-action" aria-label="重新生成" icon={<RedoOutlined />} disabled={!handlers.onRegenerateMessage} onClick={() => handlers.onRegenerateMessage?.(message)} /></Tooltip>
          <Tooltip title="从此回答创建分支"><Button type="text" size="small" className="message-action" aria-label="从此回答创建分支" icon={<BranchesOutlined />} disabled={!handlers.onBranchMessage} onClick={() => handlers.onBranchMessage?.(message)} /></Tooltip>
        </>
      )}
      {copy}
    </div>
  )
}

export function MessageView({
  message,
  onOpenLink,
  baseDirectory,
  onLinkAction,
  onOpenSubagent,
  agentName,
  onEditMessage,
  onRegenerateMessage,
  onBranchMessage,
  canRetry,
}: {
  message: ChatMessage
  onOpenLink: (href: string) => void
  baseDirectory?: string
  onLinkAction?: (action: LinkAction, context: LinkActionContext) => void
  onOpenSubagent?: (conversationId: string) => void
  agentName?: string
  onEditMessage?: (message: ChatMessage) => void
  onRegenerateMessage?: (message: ChatMessage) => void
  onBranchMessage?: (message: ChatMessage) => void
  canRetry?: boolean
}) {
  const { message: antMessage } = AntApp.useApp()
  if (message.role === 'system') {
    return (
      <div className={`system-message system-${message.status || 'info'}`} role="status">
        {message.text}
      </div>
    )
  }
  if (message.role === 'user') {
    return (
      <article className="user-message">
        <div className="user-message-content">
          {message.attachments && message.attachments.length > 0 && (
            <div className="message-attachments" aria-label="消息附件">
              {message.attachments.map((attachment) => attachment.url && (attachment.kind === 'image' || !attachment.kind) ? (
                <img key={attachment.id} src={attachment.url} alt={attachment.name} loading="lazy" />
              ) : (
                <div className="message-file" key={attachment.id}>
                  <FileTextOutlined />
                  <div><strong>{attachment.name}</strong><small>{formatFileSize(attachment.size)} · {attachment.extractedText ? '已提取内容' : '原文件'}</small></div>
                  <Tooltip title="打开附件"><Button type="text" size="small" icon={<FolderOpenOutlined />} aria-label={`打开附件 ${attachment.name}`} onClick={() => void window.astraDesktop.openAttachment(attachment.path).catch((error: unknown) => antMessage.error(error instanceof Error ? error.message : String(error)))} /></Tooltip>
                </div>
              ))}
            </div>
          )}
          {message.text && <div className="user-bubble">{message.text}</div>}
          {message.status !== 'streaming' && (message.text || Boolean(message.attachments?.length)) && (
            <MessageActions text={message.text} message={message} handlers={{ onEditMessage, onBranchMessage, canRetry }} />
          )}
        </div>
      </article>
    )
  }
  return (
    <article className="assistant-message">
      <div className="assistant-avatar"><AstraMark size={19} /></div>
      <div className="assistant-body">
        <div className="assistant-name">{agentName || 'Astra'}</div>
        {message.steps && message.steps.length > 0 ? (
          <RunSteps steps={message.steps} streaming={message.status === 'streaming'} onOpenSubagent={onOpenSubagent} />
        ) : message.tools.length > 0 && (
          <div className="tool-list">
            {message.tools.map((tool) => <ToolRow key={tool.id} {...tool} />)}
          </div>
        )}
        {message.text ? (
          <MarkdownContent content={message.text} onOpenLink={onOpenLink} baseDirectory={baseDirectory} onLinkAction={onLinkAction} />
        ) : message.status === 'streaming' ? (
          <div className="thinking-indicator" aria-label="Astra 正在思考">
            <span /><span /><span />
          </div>
        ) : null}
        {(message.text || message.tools.length > 0) && message.status !== 'streaming' && (
          <MessageActions text={message.text} message={message} handlers={{ onRegenerateMessage, onBranchMessage, canRetry }} />
        )}
        {message.usage && (
          <div className="message-usage">输入 {message.usage.input.toLocaleString()} · 输出 {message.usage.output.toLocaleString()} tokens</div>
        )}
      </div>
    </article>
  )
}
