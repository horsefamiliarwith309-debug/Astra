import { execFile } from 'node:child_process'
import { access, readFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { assertAppArchitecture, createReleaseManifest, verifyReleaseManifest } from './release-utils.mjs'

const execute = promisify(execFile)
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const releaseDir = path.join(repoRoot, 'release')
const packageJson = JSON.parse(await readFile(path.join(repoRoot, 'package.json'), 'utf8'))
const { stdout: commitOutput } = await execute('git', ['rev-parse', 'HEAD'], { cwd: repoRoot })
const updateFeedUrl = process.env.ASTRA_DESKTOP_UPDATE_FEED_URL
const preview = process.env.ASTRA_DESKTOP_PREVIEW_SIGNING === '1'
const test = process.env.ASTRA_DESKTOP_UPDATE_TEST === '1'
if (updateFeedUrl) {
  const url = new URL(updateFeedUrl)
  if (preview || test) throw new Error('只有正式签名构建可以配置公开更新源。')
  if (url.origin !== 'https://github.com' || !/^\/[\w.-]+\/[\w.-]+\/releases\/latest\/download\/?$/.test(url.pathname)
    || url.username || url.password || url.search || url.hash) {
    throw new Error('正式更新源必须是 GitHub Releases 的稳定版附件地址。')
  }
}

const appEntries = []
const artifactPaths = []
for (const [arch, directory] of [['arm64', 'mac-arm64'], ['x64', 'mac']]) {
  const appPath = path.join(releaseDir, directory, 'Astra Desktop.app')
  try {
    await access(path.join(appPath, 'Contents', 'Resources', 'app.asar'))
  } catch (error) {
    if (error.code !== 'ENOENT') throw error
    if (updateFeedUrl) throw new Error(`正式分发缺少 ${arch} 应用包。`, { cause: error })
    continue
  }
  await assertAppArchitecture(appPath, arch)
  if (updateFeedUrl) await execute('xcrun', ['stapler', 'validate', appPath])
  appEntries.push({ arch, appPath })
  const baseName = `${packageJson.name}-${packageJson.version}-${arch}`
  for (const extension of updateFeedUrl || test ? ['dmg', 'zip'] : ['dmg']) {
    const artifactPath = path.join(releaseDir, `${baseName}.${extension}`)
    await access(artifactPath)
    artifactPaths.push(artifactPath)
  }
}

const { manifestPath } = await createReleaseManifest({
  repoRoot, releaseDir, artifactPaths, appEntries, commit: commitOutput.trim(), updateFeedUrl,
})
await verifyReleaseManifest(manifestPath)
console.log(`发布清单已生成：${manifestPath}`)
