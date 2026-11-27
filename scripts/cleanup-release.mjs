import { rm } from 'node:fs/promises'
import path from 'node:path'

const root = path.resolve('release')
const keep = process.arch === 'arm64' ? 'mac-arm64' : 'mac'
const remove = keep === 'mac-arm64' ? 'mac' : 'mac-arm64'

await rm(path.join(root, remove), { recursive: true, force: true })
