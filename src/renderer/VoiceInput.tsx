import { useEffect, useState } from 'react'
import { App as AntApp, Button, Select, Tooltip } from 'antd'
import { AudioOutlined, CloseOutlined, LoadingOutlined, StopOutlined } from '@ant-design/icons'
import type { VoiceInputLocale, VoiceInputState } from '@shared/types'

const initialState: VoiceInputState = { status: 'idle', locale: 'zh-CN', elapsedMs: 0 }

export function VoiceInput({
  disabled,
  onTranscript,
}: {
  disabled?: boolean
  onTranscript: (text: string) => void
}) {
  const { message } = AntApp.useApp()
  const [state, setState] = useState<VoiceInputState>(initialState)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    let active = true
    void window.astraDesktop.getVoiceInputState().then((value) => { if (active) setState(value) }).catch(() => undefined)
    const unsubscribe = window.astraDesktop.onVoiceState((value) => { if (active) setState(value) })
    return () => {
      active = false
      unsubscribe()
      void window.astraDesktop.cancelVoiceInput().catch(() => undefined)
    }
  }, [])

  const start = async () => {
    if (busy || disabled) return
    setBusy(true)
    try {
      setState(await window.astraDesktop.startVoiceInput(state.locale))
    } catch (cause) {
      message.error(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusy(false)
    }
  }

  const stop = async () => {
    if (busy) return
    setBusy(true)
    try {
      const result = await window.astraDesktop.stopVoiceInput()
      if (result.text.trim()) onTranscript(result.text)
    } catch (cause) {
      message.error(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusy(false)
    }
  }

  const cancel = async () => {
    if (busy) return
    setBusy(true)
    try {
      await window.astraDesktop.cancelVoiceInput()
    } catch (cause) {
      message.error(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusy(false)
    }
  }

  const openSettings = () => {
    const section = state.code === 'speech_denied' ? 'speech' : 'microphone'
    void window.astraDesktop.openVoicePrivacySettings(section).catch((cause) => message.error(cause instanceof Error ? cause.message : String(cause)))
  }

  if (state.status === 'recording' || state.status === 'requesting' || state.status === 'transcribing') {
    const recording = state.status === 'recording'
    return (
      <div className="voice-control is-active" aria-live="polite">
        <span className="voice-status">
          {recording ? <AudioOutlined /> : <LoadingOutlined spin />}
          {recording ? `录音中 ${formatElapsed(state.elapsedMs)}` : state.status === 'transcribing' ? '正在转文字…' : '正在请求权限…'}
        </span>
        <Tooltip title="停止并转文字"><Button type="text" size="small" icon={<StopOutlined />} aria-label="停止语音输入" disabled={!recording || busy} loading={busy && !recording} onClick={() => void stop()} /></Tooltip>
        <Tooltip title="取消录音"><Button type="text" size="small" icon={<CloseOutlined />} aria-label="取消语音输入" disabled={busy} onClick={() => void cancel()} /></Tooltip>
      </div>
    )
  }

  return (
    <div className="voice-control">
      <Select
        size="small"
        value={state.locale}
        aria-label="语音语言"
        className="voice-locale"
        disabled={disabled || busy}
        options={[{ value: 'zh-CN', label: '中文' }, { value: 'en-US', label: 'EN' }]}
        onChange={(locale: VoiceInputLocale) => setState((current) => ({ ...current, locale }))}
      />
      <Tooltip title="语音输入（本地转文字）"><Button type="text" size="small" icon={<AudioOutlined />} aria-label="开始语音输入" disabled={disabled || busy} loading={busy} onClick={() => void start()} /></Tooltip>
      {state.status === 'error' && (
        <span className="voice-error" role="alert">
          {state.error || '语音输入不可用'}
          {(state.code === 'microphone_denied' || state.code === 'speech_denied') && <Button type="link" size="small" onClick={openSettings}>打开设置</Button>}
        </span>
      )}
    </div>
  )
}

function formatElapsed(milliseconds: number): string {
  const seconds = Math.max(0, Math.floor(milliseconds / 1000))
  return `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`
}
