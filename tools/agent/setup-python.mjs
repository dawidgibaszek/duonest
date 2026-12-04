import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

if (process.platform !== 'win32' || process.arch !== 'x64') {
  throw new Error('This bootstrap targets Windows x64. On other platforms use uv python install --no-bin 3.13.18.')
}

const cache = join(import.meta.dirname, '..', '..', '.cache', 'duonest-python')
const pythonRoot = join(cache, 'python')
const python = join(pythonRoot, 'cpython-3.13.18-windows-x86_64-none', 'python.exe')
const uv = join(cache, 'uv.exe')
const env = {}
for (const name of ['Path', 'SystemRoot', 'WINDIR', 'LOCALAPPDATA', 'USERPROFILE', 'TEMP', 'TMP']) {
  if (process.env[name]) env[name] = process.env[name]
}

function assertHash(bytes, expected) {
  if (createHash('sha256').update(bytes).digest('hex') !== expected) {
    throw new Error('Unexpected SHA-256 for the uv distribution.')
  }
}

function run(command, args, additions = {}) {
  const result = spawnSync(command, args, { cwd: cache, env: { ...env, ...additions }, stdio: 'inherit', windowsHide: true })
  if (result.error) throw result.error
  if (result.status !== 0) throw new Error(`${command} exited with code ${result.status}.`)
}

if (!existsSync(python)) {
  await mkdir(cache, { recursive: true })
  if (!existsSync(uv)) {
    const url = 'https://github.com/astral-sh/uv/releases/download/0.13.12/uv-x86_64-pc-windows-msvc.zip'
    const download = await fetch(url)
    if (!download.ok) throw new Error(`uv download failed with HTTP ${download.status}.`)
    const bytes = Buffer.from(await download.arrayBuffer())
    assertHash(bytes, '12c4aa5774d2924cbc8b9b7a6b351951f9dfc5d7f11995742ed558434114bd1d')
    const archive = join(cache, 'uv-0.13.12.zip')
    await writeFile(archive, bytes)
    run('tar.exe', ['-xf', archive, 'uv.exe'])
  }
  assertHash(await readFile(uv), 'e7dda63e9ff3a853ccc9fab500cd76ee5d1d9b33565ffc51f0d29561c23e3be3')
  run(uv, ['--no-config', 'python', 'install', '--no-bin', '3.13.18'], {
    UV_CACHE_DIR: join(cache, 'uv-cache'),
    UV_PYTHON_INSTALL_DIR: pythonRoot,
    UV_NO_PROGRESS: '1',
  })
}

if (!existsSync(python)) throw new Error('Python executable was not installed.')
console.log(python)
