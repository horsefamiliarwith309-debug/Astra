import { execFile } from 'node:child_process'
import { access } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'

const execute = promisify(execFile)
const inheritedEnvironmentKeys = ['HOME', 'ASTRA_LOCAL_STATE_ROOT', 'ASTRA_DESKTOP_UPDATE_FEED_URL']

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

async function installedVersion(appPath: string): Promise<string> {
  const { stdout } = await execute('/usr/libexec/PlistBuddy', [
    '-c',
    'Print:CFBundleShortVersionString',
    path.join(appPath, 'Contents', 'Info.plist'),
  ])
  return stdout.trim()
}

async function restart(): Promise<void> {
  const [appPath, previousPid, previousVersion, ...launchArgs] = process.argv.slice(2)
  const pid = Number(previousPid)
  if (!appPath || !Number.isInteger(pid) || pid <= 0 || !previousVersion) {
    throw new Error('更新重启参数无效。')
  }

  for (let attempt = 0; attempt < 480; attempt++) {
    try {
      process.kill(pid, 0)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ESRCH') throw error
      break
    }
    if (attempt === 479) throw new Error('旧应用未在更新安装前退出。')
    await delay(250)
  }

  for (let attempt = 0; attempt < 480; attempt++) {
    try {
      await access(path.join(appPath, 'Contents', 'MacOS', path.basename(appPath, '.app')))
      if (await installedVersion(appPath) !== previousVersion) break
    } catch {
      // The updater may still be replacing the bundle.
    }
    if (attempt === 479) throw new Error('更新安装未在 120 秒内完成。')
    await delay(250)
  }

  const openArgs = ['-n', '-a', appPath]
  for (const key of inheritedEnvironmentKeys) {
    const value = process.env[key]
    if (value) openArgs.push('--env', `${key}=${value}`)
  }
  openArgs.push('--args', ...launchArgs)
  await execute('open', openArgs)
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  void restart().catch((error) => {
    console.error(error instanceof Error ? error.message : String(error))
    process.exitCode = 1
  })
}
