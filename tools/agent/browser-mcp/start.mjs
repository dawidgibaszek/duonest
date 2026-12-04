import { spawn } from 'node:child_process'
import { existsSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'

const cli = join(import.meta.dirname, 'node_modules', '@playwright', 'mcp', 'cli.js')
if (!existsSync(cli)) {
  console.error('Install Browser MCP: npm ci --prefix tools/agent/browser-mcp --ignore-scripts')
  process.exit(1)
}
const artifacts = join(import.meta.dirname, 'artifacts')
mkdirSync(artifacts, { recursive: true })

const browserEnv = {}
for (const key of [
  'PATH', 'Path', 'SYSTEMROOT', 'SystemRoot', 'WINDIR', 'COMSPEC',
  'LOCALAPPDATA', 'USERPROFILE', 'PROGRAMFILES', 'PROGRAMFILES(X86)',
  'HOME', 'TMP', 'TEMP', 'TMPDIR', 'LANG',
]) {
  if (process.env[key] !== undefined) browserEnv[key] = process.env[key]
}

const localOrigins = [3000, 4173].flatMap(port => [
  `http://127.0.0.1:${port}`,
  `http://localhost:${port}`,
]).join(';')
const server = spawn(process.execPath, [
  cli, '--browser', 'chrome', '--headless', '--sandbox', '--isolated',
  '--ignore-roots', '--block-service-workers', '--no-webmcp',
  '--allowed-origins', localOrigins, '--output-dir', artifacts,
  '--output-max-size', '25000000', '--codegen', 'none',
], {
  cwd: artifacts,
  env: browserEnv,
  stdio: 'inherit',
  windowsHide: true,
})

server.once('error', error => {
  console.error(error.message)
  process.exitCode = 1
})
server.once('exit', code => {
  process.exitCode = code ?? 1
})
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.once(signal, () => server.kill(signal))
}
