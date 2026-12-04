import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import {
  mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

const script = fileURLToPath(new URL('./code-index.mjs', import.meta.url))
const project = path.resolve(path.dirname(script), '..', '..')

test('indexes approved source and refreshes only changed files', () => {
  const tempRoot = realpathSync(tmpdir())
  const fixture = mkdtempSync(path.join(tempRoot, 'duonest-code-index-'))
  const run = (binary, args) => execFileSync(binary, args, { cwd: fixture, encoding: 'utf8' })
  const cli = (...args) => JSON.parse(run(process.execPath, [script, ...args]))
  const write = (file, content) => {
    const target = path.join(fixture, file)
    mkdirSync(path.dirname(target), { recursive: true })
    writeFileSync(target, content)
  }

  try {
    run('git', ['init', '--quiet'])
    write('package.json', '{}')
    write('functions/package.json', '{}')
    write('firebase.json', '{"hosting":{"rewrites":[{"source":"/api/**","function":"api"}]}}')
    write('composables/useExample.ts', "export const send = () => fetch('/api/example', { method: 'POST' })")
    write('pages/example.vue', "<template><div/></template>\n<script setup lang=\"ts\">\nimport { send } from '~/composables/useExample'\nsend()\n</script>")
    write('functions/src/index.ts', "import { handle } from './example'; app.post('/api/example', handle)")
    write('functions/src/example.ts', 'export function handle() {}')
    write('functions/tests/example.cjs', "const { handle } = require('../lib/example'); handle()")
    write('functions/.env', 'FIXTURE_VALUE=do-not-index')
    write('functions/src/generated/generated.ts', 'export function GeneratedName() {}')
    write('functions/src/private-key.ts', 'export function ExcludedName() {}')
    run('git', ['add', '--force', '.'])
    run('git', [
      '-c', 'core.hooksPath=' + fixture, '-c', 'user.name=Index Test',
      '-c', 'user.email=index@example.invalid', '-c', 'commit.gpgsign=false',
      'commit', '--quiet', '-m', 'Fixture',
    ])
    const linkType = process.platform === 'win32' ? 'junction' : 'dir'
    symlinkSync(path.join(project, 'node_modules'), path.join(fixture, 'node_modules'), linkType)
    symlinkSync(path.join(project, 'functions', 'node_modules'), path.join(fixture, 'functions', 'node_modules'), linkType)

    const initial = cli('build')
    assert.equal(initial.indexed, 6)
    assert.equal(initial.parsed, 6)
    assert.deepEqual(initial.skipped, [])
    const trace = cli('trace', 'pages/example.vue', 'handle')
    assert.equal(trace.total, 3)
    assert.equal(trace.results[0].line, 3)
    assert.equal(trace.results[1].method, 'post')
    assert.equal(cli('impact', 'handle').results[1].from, 'functions/tests/example.cjs')
    assert.equal(cli('refs', 'send').total, 3)
    const raw = readFileSync(path.join(fixture, '.codex/cache/code-index.json'), 'utf8')
    assert.doesNotMatch(raw, /do-not-index|ExcludedName|GeneratedName/u)
    assert.equal(cli('build').reused, 6)

    write('functions/src/example.ts', 'export function renamedHandle() {}')
    assert.equal(cli('status').stale, true)
    const stale = spawnSync(process.execPath, [script, 'symbol', 'handle'], { cwd: fixture, encoding: 'utf8' })
    assert.equal(stale.status, 1)
    assert.match(stale.stderr, /stale/u)
    const refreshed = cli('build')
    assert.equal(refreshed.parsed, 1)
    assert.equal(refreshed.reused, 5)
    assert.equal(cli('symbol', 'renamedHandle').total, 1)
    assert.deepEqual(cli('changes').edited.results, ['functions/src/example.ts'])
  } finally {
    if (path.dirname(fixture) === tempRoot && path.basename(fixture).startsWith('duonest-code-index-')) {
      rmSync(fixture, { recursive: true, force: true })
    }
  }
})
