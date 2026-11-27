import { useEffect, useRef, type ReactNode } from 'react'
import { Button, Empty, Spin, Tag, Tooltip } from 'antd'
import { CheckCircleFilled, CloseCircleFilled, CloseOutlined, LoadingOutlined, RobotOutlined, StopOutlined } from '@ant-design/icons'
import type { Conversation, SubagentStatus } from '@shared/types'
import type { LinkAction, LinkActionContext } from './links'
import { MessageView } from './ChatContent'

const statusContent: Record<SubagentStatus, { label: string; icon: ReactNode; className: string }> = {
  running: { label: '运行中', icon: <LoadingOutlined spin />, className: 'running' },
  completed: { label: '已完成', icon: <CheckCircleFilled />, className: 'completed' },
  failed: { label: '失败', icon: <CloseCircleFilled />, className: 'failed' },
  stopped: { label: '已停止', icon: <StopOutlined />, className: 'stopped' },
}

export function SubagentPanel({
  subagent,
  onClose,
  onOpenLink,
  baseDirectory,
  onLinkAction,
}: {
  subagent: Conversation
  onClose: () => void
  onOpenLink: (href: string) => void
  baseDirectory?: string
  onLinkAction?: (action: LinkAction, context: LinkActionContext) => void
}) {
  const scrollRef = useRef<HTMLDivElement>(null)
  const followLatestRef = useRef(true)
  const metadata = subagent.subagent
  const status = statusContent[metadata?.status || 'running']

  useEffect(() => {
    followLatestRef.current = true
    const element = scrollRef.current
    if (element) element.scrollTop = element.scrollHeight
  }, [subagent.id])

  useEffect(() => {
    const element = scrollRef.current
    if (element && followLatestRef.current) element.scrollTop = element.scrollHeight
  }, [subagent.messages.length, subagent.updatedAt, metadata?.status])

  return (
    <section className="browser-panel subagent-panel" aria-label="子智能体对话">
      <div className="browser-toolbar">
        <RobotOutlined className="document-icon" />
        <div className="document-heading">
          <strong title={metadata?.name || subagent.title}>{metadata?.name || subagent.title}</strong>
          <span title={metadata?.description}>{metadata?.description || 'Astra 原生子智能体'}</span>
        </div>
        <Tag className={`subagent-status subagent-status-${status.className}`} icon={status.icon}>{status.label}</Tag>
        <Tooltip title="关闭子智能体对话">
          <Button type="text" size="small" icon={<CloseOutlined />} aria-label="关闭子智能体对话" onClick={onClose} />
        </Tooltip>
      </div>
      {metadata?.error && <div className="browser-error" role="alert">{metadata.error}</div>}
      <div
        className="subagent-scroll"
        ref={scrollRef}
        onScroll={() => {
          const element = scrollRef.current
          if (element) followLatestRef.current = element.scrollHeight - element.scrollTop - element.clientHeight <= 72
        }}
      >
        {subagent.messages.length > 0 ? (
          <div className="subagent-messages">
            {subagent.messages.map((message) => (
              <MessageView key={message.id} message={message} onOpenLink={onOpenLink} baseDirectory={baseDirectory} onLinkAction={onLinkAction} agentName={metadata?.name || '子智能体'} />
            ))}
          </div>
        ) : metadata?.status === 'running' ? (
          <div className="document-status" role="status"><Spin description="正在启动子智能体…" /></div>
        ) : metadata?.status === 'failed' ? (
          <Empty description="子智能体失败，未返回对话" />
        ) : (
          <Empty description="暂无可显示的子智能体对话" />
        )}
      </div>
      <div className="document-caption">Astra 原生子智能体 · 只读对话</div>
    </section>
  )
}
