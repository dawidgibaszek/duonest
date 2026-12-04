import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../../', import.meta.url))
const options = new Set(process.argv.slice(2))
const allowed = ['--check', '--refresh-deps', '--skip-browser', '--with-python', '--help']

if (options.has('--help')) {
  console.log('Usage: node tools/agent/setup.mjs [--check | --refresh-deps] [--skip-browser] [--with-python]')
  process.exit(0)
}

for (const option of options) {
  if (!allowed.includes(option)) throw new Error(`Unknown option: ${option}. Use --help for usage.`)
}
const checkOnly = options.has('--check')
if (checkOnly && (options.has('--refresh-deps') || options.has('--with-python'))) {
  throw new Error('--check cannot be combined with dependency installation options.')
}

const packages = [
  { directory: '.', receipt: 'app', probe: 'nuxt' },
  { directory: 'functions', receipt: 'functions', probe: 'typescript' },
  { directory: 'minigames', receipt: 'minigames', probe: '@colyseus/core' },
]
if (!options.has('--skip-browser')) {
  packages.push({ directory: 'tools/agent/browser-mcp', receipt: 'browser', probe: '@playwright/mcp' })
}
const receipts = join(root, '.codex', 'cache', 'setup')

function run(program, args, cwd = root) {
  const result = spawnSync(program, args, { cwd, stdio: 'inherit', windowsHide: true })
  if (result.error) throw result.error
  if (result.status !== 0) throw new Error(`${program} ${args.join(' ')} failed (exit ${result.status ?? result.signal}).`)
}

function install({ directory, receipt, probe }) {
  const cwd = join(root, directory)
  const label = directory === '.' ? 'the repository root' : directory
  const lockFile = join(cwd, 'package-lock.json')
  const lock = readFileSync(lockFile)
  const expectedVersion = JSON.parse(lock).packages[`node_modules/${probe}`]?.version
  const installed = join(cwd, 'node_modules', probe, 'package.json')
  const ready = existsSync(installed) && JSON.parse(readFileSync(installed, 'utf8')).version === expectedVersion
  const stamp = join(receipts, `${receipt}.sha256`)
  const fingerprint = createHash('sha256')
    .update(lock)
    .update(readFileSync(join(cwd, 'package.json')))
    .update(`${process.platform} ${process.arch} ${process.version}`)
    .digest('hex')

  if (checkOnly) {
    if (!ready) throw new Error(`Dependencies missing or outdated in ${directory}. Run setup without --check.`)
    console.log(`Dependencies found in ${label} (${probe} ${expectedVersion}).`)
    return
  }
  if (ready && !options.has('--refresh-deps') && existsSync(stamp) && readFileSync(stamp, 'utf8') === fingerprint) {
    console.log(`Lockfile already installed in ${label}.`)
    return
  }
  console.log(`Installing dependencies from the lockfile in ${label}.`)
  if (process.platform === 'win32') {
    run('cmd.exe', ['/d', '/c', 'npm.cmd ci --ignore-scripts --no-audit --no-fund'], cwd)
  } else {
    run('npm', ['ci', '--ignore-scripts', '--no-audit', '--no-fund'], cwd)
  }
  mkdirSync(receipts, { recursive: true })
  writeFileSync(stamp, fingerprint)
}

try {
  run(process.execPath, ['tools/agent/verify.mjs', 'skills'])
  for (const workspace of packages) install(workspace)
  if (options.has('--with-python')) run(process.execPath, ['tools/agent/setup-python.mjs'])
  run(process.execPath, ['tools/agent/code-index.mjs', checkOnly ? 'status' : 'build'])
  run(process.execPath, ['tools/agent/verify.mjs', 'docs'])
  const codex = spawnSync('codex', ['--version'], { cwd: root, encoding: 'utf8', windowsHide: true })
  if (codex.error?.code === 'ENOENT') {
    console.log('Codex CLI is absent. The local index and documentation are available to other agents.')
  } else {
    if (codex.error || codex.status !== 0) throw new Error('Codex CLI failed its version check.')
    console.log(codex.stdout.trim())
    const registration = spawnSync('codex', ['mcp', 'get', 'duonest_browser', '--json'], {
      cwd: root,
      encoding: 'utf8',
      timeout: 15000,
      windowsHide: true,
    })
    if (registration.error) throw registration.error
    if (registration.status === 0) {
      run(process.execPath, ['tools/agent/verify.mjs', 'config'])
    } else {
      console.log('Codex does not load the project MCP yet. Open this checkout in Codex, review the project trust prompt, then run: node tools/agent/verify.mjs config')
    }
  }
  if (!options.has('--skip-browser')) {
    console.log('With Chrome installed, test the browser MCP: node tools/agent/browser-mcp/smoke.mjs')
  }
} catch (error) {
  console.error(error.message)
  process.exitCode = 1
}
