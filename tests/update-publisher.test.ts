import { describe, expect, it } from 'vitest'
import { assertPublisherCompatibility, onlineInstallUnavailableReasonFromCodesign, updatePublisherFromCodesign } from '../src/main/update-publisher'

const developerSignature = `Executable=/Applications/Astra Desktop.app/Contents/MacOS/Astra Desktop
Identifier=local.matrixorigin.astra-desktop
Format=app bundle with Mach-O thin (arm64)
Authority=Developer ID Application: Example Developer (TEAM123)
TeamIdentifier=TEAM123
Timestamp=2026-12-02T00:00:00Z`

describe('update publisher verification', () => {
  it('requires a Developer ID publisher for online installation', () => {
    expect(updatePublisherFromCodesign(developerSignature)).toEqual({ teamIdentifier: 'TEAM123' })
    expect(onlineInstallUnavailableReasonFromCodesign(developerSignature)).toBeNull()
    expect(onlineInstallUnavailableReasonFromCodesign('Signature=adhoc\nTeamIdentifier=not set')).toMatch(/DMG 手动更新/)
  })

  it('rejects an ad-hoc update and a different Developer ID team', () => {
    expect(() => assertPublisherCompatibility(developerSignature, 'Signature=adhoc\nTeamIdentifier=not set')).toThrow(/发布者/)
    expect(() => assertPublisherCompatibility(developerSignature, developerSignature.replaceAll('TEAM123', 'OTHER456'))).toThrow(/不一致/)
    expect(() => assertPublisherCompatibility('Signature=adhoc\nTeamIdentifier=not set', developerSignature)).toThrow(/临时签名预览版/)
    expect(() => assertPublisherCompatibility(developerSignature, developerSignature)).not.toThrow()
  })
})
