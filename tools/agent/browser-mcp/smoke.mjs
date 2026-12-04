import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { join } from 'node:path'
import { createInterface } from 'node:readline'

const fixture = createServer((_request, response) => {
  response.setHeader('content-type', 'text/html; charset=utf-8')
  response.end('<title>DuoNest MCP Smoke</title><h1>Local fixture</h1><button onclick="this.textContent=\'Done\'">Verify</button>')
})
fixture.listen(4173, '127.0.0.1')
await once(fixture, 'listening')
let outOfScopeRequests = 0
const outOfScope = createServer((_request, response) => {
  outOfScopeRequests++
  response.end('Out-of-scope fixture')
})
outOfScope.listen(0, '127.0.0.1')
await once(outOfScope, 'listening')

const child = spawn(process.execPath, [join(import.meta.dirname, 'start.mjs')], {
  stdio: ['pipe', 'pipe', 'inherit'],
  windowsHide: true,
})
const lines = createInterface({ input: child.stdout })
const replies = lines[Symbol.asyncIterator]()
let requestId = 0

function send(message) {
  child.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...message }) + '\n')
}

async function request(method, params = {}) {
  const id = ++requestId
  send({ id, method, params })
  for (;;) {
    const line = await replies.next()
    assert.ok(!line.done, `Server closed during ${method}`)
    const reply = JSON.parse(line.value)
    if (reply.id !== id) continue
    assert.ok(!reply.error, JSON.stringify(reply.error))
    return reply.result
  }
}

async function call(name, args) {
  const result = await request('tools/call', { name, arguments: args })
  assert.ok(!result.isError, JSON.stringify(result.content))
  return result.content
}

const timeout = setTimeout(() => child.kill(), 45000)
try {
  const init = await request('initialize', {
    protocolVersion: '2025-03-26',
    capabilities: {},
    clientInfo: { name: 'duonest-browser-smoke', version: '1' },
  })
  assert.equal(init.serverInfo.version, '1.66.0-alpha-2026-11-18')
  send({ method: 'notifications/initialized' })
  const { tools } = await request('tools/list')
  for (const name of ['browser_navigate', 'browser_click', 'browser_snapshot', 'browser_take_screenshot']) {
    assert.ok(tools.some(tool => tool.name === name), `Missing ${name}`)
  }
  await call('browser_navigate', { url: 'http://127.0.0.1:4173' })
  await call('browser_click', { element: 'Verify button', target: 'button' })
  assert.match(JSON.stringify(await call('browser_snapshot', {})), /Local fixture.*Done/s)
  const screenshot = await call('browser_take_screenshot', { type: 'png' })
  assert.ok(screenshot.some(item => item.type === 'image' && item.mimeType === 'image/png'))
  for (const url of [
    `http://127.0.0.1:${outOfScope.address().port}`,
    new URL('./package.json', import.meta.url).href,
  ]) {
    const result = await request('tools/call', { name: 'browser_navigate', arguments: { url } })
    assert.ok(result.isError, `Unexpected successful navigation to ${url}`)
  }
  assert.equal(outOfScopeRequests, 0)
  await call('browser_close', {})
  console.log(`Playwright MCP 0.0.86 (engine ${init.serverInfo.version}): ${tools.length} available tools; navigation, click, snapshot, PNG and blocked navigation checks passed.`)
} finally {
  clearTimeout(timeout)
  child.stdin.end()
  lines.close()
  fixture.close()
  outOfScope.close()
}
