import { spawnSync } from 'node:child_process'

export interface UpdatePublisher {
  teamIdentifier: string
}

const MANUAL_UPDATE_REASON = '当前临时签名预览版不能安全校验在线更新发布者。请从发布页下载对应架构的 DMG 手动更新。'

export function updatePublisherFromCodesign(details: string): UpdatePublisher | null {
  if (!/^Authority=Developer ID Application:/m.test(details)) return null
  const teamIdentifier = /^TeamIdentifier=(\S+)\s*$/m.exec(details)?.[1]
  return teamIdentifier && teamIdentifier !== 'not set' ? { teamIdentifier } : null
}

export function onlineInstallUnavailableReasonFromCodesign(details: string): string | null {
  return updatePublisherFromCodesign(details) ? null : MANUAL_UPDATE_REASON
}

export function assertPublisherCompatibility(currentDetails: string, nextDetails: string): void {
  const reason = onlineInstallUnavailableReasonFromCodesign(currentDetails)
  if (reason) throw new Error(reason)
  const current = updatePublisherFromCodesign(currentDetails)!
  const next = updatePublisherFromCodesign(nextDetails)
  if (!next || next.teamIdentifier !== current.teamIdentifier) {
    throw new Error('更新包的 Developer ID 发布者与当前应用不一致，已拒绝安装并保留原应用。')
  }
}

function codesignDetails(appPath: string): string {
  const result = spawnSync('codesign', ['-dv', '--verbose=4', appPath], {
    encoding: 'utf8',
    env: { ...process.env, LC_ALL: 'C' },
  })
  if (result.error) throw new Error('无法检查应用签名，已停止在线更新安装。', { cause: result.error })
  return result.stderr || result.stdout || ''
}

export function onlineInstallUnavailableReason(appPath: string): string | null {
  try {
    return onlineInstallUnavailableReasonFromCodesign(codesignDetails(appPath))
  } catch (error) {
    return error instanceof Error ? error.message : String(error)
  }
}

export function assertMatchingUpdatePublisher(currentAppPath: string, nextAppPath: string): void {
  assertPublisherCompatibility(codesignDetails(currentAppPath), codesignDetails(nextAppPath))
}
