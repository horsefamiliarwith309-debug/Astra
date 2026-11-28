import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const outputDirectory = path.join(root, 'out', 'main')
const output = path.join(outputDirectory, 'astra-speech')
const source = path.join(root, 'src', 'main', 'speech-helper.swift')
const workDirectory = mkdtempSync(path.join(tmpdir(), 'astra-speech-build-'))
mkdirSync(outputDirectory, { recursive: true })

function run(command, args) {
  const result = spawnSync(command, args, { stdio: 'inherit' })
  if (result.error) throw result.error
  if (result.status !== 0) throw new Error(`${command} exited with status ${result.status ?? 1}`)
}

try {
  // Compile against macOS 13 for both Electron targets, then create the same
  // universal bundle pattern used by desktop-input (without clang lipo flags
  // being passed to Swift's driver).
  const arm64 = path.join(workDirectory, 'astra-speech-arm64')
  const x86_64 = path.join(workDirectory, 'astra-speech-x86_64')
  run('xcrun', ['swiftc', '-O', '-target', 'arm64-apple-macosx13.0', '-framework', 'Speech', '-framework', 'AVFoundation', source, '-o', arm64])
  run('xcrun', ['swiftc', '-O', '-target', 'x86_64-apple-macosx13.0', '-framework', 'Speech', '-framework', 'AVFoundation', source, '-o', x86_64])
  run('xcrun', ['lipo', '-create', arm64, x86_64, '-output', output])
  const architectures = spawnSync('xcrun', ['lipo', '-archs', output], { encoding: 'utf8' }).stdout.trim().split(/\s+/).sort()
  if (architectures.join(' ') !== 'arm64 x86_64') throw new Error(`Unexpected helper architectures: ${architectures.join(' ')}`)
} catch (error) {
  console.error(error)
  process.exitCode = 1
} finally {
  rmSync(workDirectory, { recursive: true, force: true })
}
