import { MessageOutlined, StarFilled, StarOutlined } from '@ant-design/icons'
import { Modal } from 'antd'
import type { Workspace } from '@shared/types'
import { AstraMark } from './AstraMark'
import { WorkspaceIcon } from './WorkspaceIcon'
import { DISCOVERY_DETAILS, DISCOVERY_IDS, type DiscoveryId } from './wyccc-secrets'

export function WycccObservatory({ open, discovered, onClose }: {
  open: boolean
  discovered: ReadonlySet<DiscoveryId>
  onClose: () => void
}) {
  const complete = DISCOVERY_IDS.every((id) => discovered.has(id))
  return (
    <Modal
      title={<span><StarFilled /> 观星台</span>}
      open={open}
      onCancel={onClose}
      footer={null}
      width={440}
      className="wyccc-observatory"
      destroyOnHidden
    >
      <div className="wyccc-observatory-intro">
        <strong>你找到了 wyccc 藏起来的一颗星。</strong>
        <p>不赶进度的时候，也记得看看星星。</p>
      </div>
      <div className="wyccc-discovery-list" aria-label="彩蛋发现进度">
        {DISCOVERY_IDS.map((id) => {
          const found = discovered.has(id)
          const detail = DISCOVERY_DETAILS[id]
          return (
            <div className={`wyccc-discovery-row ${found ? 'is-found' : ''}`} key={id} data-discovery-id={id}>
              {found ? <StarFilled aria-label="已发现" /> : <StarOutlined aria-label="未发现" />}
              <span>{found ? detail.title : detail.hint}</span>
            </div>
          )
        })}
      </div>
      {complete && <div className="wyccc-complete">工作台观星完成。<br />谢谢你认真使用这些细节。— wyccc</div>}
      <div className="wyccc-author">Crafted by wyccc</div>
    </Modal>
  )
}

export function WycccMoment({ ignition, handshake, note }: {
  ignition: Workspace | null
  handshake: boolean
  note: string
}) {
  if (!ignition && !handshake && !note) return null
  return (
    <div className="wyccc-moment" role="status" aria-live="polite">
      <div className="wyccc-moment-content">
        {ignition && (
          <>
            <div className="wyccc-ignition-icon"><WorkspaceIcon workspace={ignition} size="preview" /></div>
            <span>✦ 已点火</span>
          </>
        )}
        {handshake && (
          <>
            <div className="wyccc-handshake-icons"><MessageOutlined /><StarFilled /><MessageOutlined /></div>
            <span>✦ 协作默契 +1</span>
          </>
        )}
        {note && (
          <>
            <div className="wyccc-note-mark"><AstraMark size={30} /></div>
            <span>{note}</span>
          </>
        )}
      </div>
    </div>
  )
}

export function BuildFossil({ open, onClose, build, cliVersion }: {
  open: boolean
  onClose: () => void
  build?: { commit: string; time: string; appVersion: string }
  cliVersion: string
}) {
  return (
    <Modal title={<span><StarFilled /> 版本化石</span>} open={open} onCancel={onClose} footer={null} width={440} destroyOnHidden>
      <div className="wyccc-fossil">
        <div><span>Astra Desktop</span><strong>{build?.appVersion || '0.1.0'}</strong></div>
        <div><span>Astra CLI</span><strong>{cliVersion || '未检测到'}</strong></div>
        <div><span>Commit</span><strong>{build?.commit || 'local'}</strong></div>
        <div><span>构建时间</span><strong>{build?.time ? new Date(build.time).toLocaleString('zh-CN') : '本地开发构建'}</strong></div>
        <p>Crafted by wyccc</p>
      </div>
    </Modal>
  )
}
