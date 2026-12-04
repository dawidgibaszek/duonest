import { spawnSync } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const root = new URL('../../', import.meta.url)
const baselineFile = new URL('architecture-baseline.json', import.meta.url)
const [action, ...args] = process.argv.slice(2)

function command(program, arguments_) {
  const result = spawnSync(program, arguments_, {
    cwd: fileURLToPath(root),
    encoding: 'utf8',
    timeout: 25000,
    maxBuffer: 8 * 1024 * 1024,
  })
  if (result.error || result.status !== 0) {
    throw new Error(`${program} ${arguments_.join(' ')} failed: ${result.error?.message ?? result.stderr.trim().slice(-1600)}`)
  }
  return result.stdout
}

function docs() {
  const baseline = JSON.parse(readFileSync(baselineFile, 'utf8'))
  const current = new Map()
  for (const [path, anchor] of Object.entries(baseline)) {
    try {
      const source = readFileSync(new URL(path, root), 'utf8').replace(/\r\n/g, '\n')
      current.set(path, createHash('sha256').update(source).digest('hex'))
    } catch (error) {
      if (error.code !== 'ENOENT') throw error
      console.error(`Missing architecture anchor ${path}`)
      process.exitCode = 1
      return
    }
    if (args[0] !== '--refresh' && anchor.sha256 !== current.get(path)) {
      console.error(`Review ${path} → ${anchor.notes.join(', ')}`)
      process.exitCode = 1
    }
  }
  if (args[0] === '--refresh') {
    const paths = args.slice(1)
    if (!paths.length || paths.some(path => !Object.hasOwn(baseline, path))) {
      throw new Error('Provide one or more known anchor paths after --refresh.')
    }
    for (const path of paths) baseline[path].sha256 = current.get(path)
    writeFileSync(baselineFile, JSON.stringify(baseline, null, 2) + '\n')
    console.log(`Refreshed ${paths.length} reviewed architecture anchors.`)
  } else if (!process.exitCode) {
    console.log(`Architecture anchors match (${current.size}).`)
  }
}

function config() {
  const output = command('codex', ['app-server', '--strict-config', '--print-startup-config'])
  JSON.parse(output)
  const browser = JSON.parse(command('codex', ['mcp', 'get', 'duonest_browser', '--json']))
  if (!browser.enabled || browser.transport?.command !== 'node'
    || !browser.transport.args?.some(arg => arg.includes('tools/agent/browser-mcp/start.mjs'))
    || !browser.enabled_tools?.includes('browser_snapshot')) {
    throw new Error('DuoNest browser MCP is not active in the effective project configuration.')
  }
  console.log('Codex startup configuration and effective DuoNest browser registration accepted.')
  const agents = new URL('.codex/agents/', root)
  const roles = readdirSync(agents).filter(name => name.endsWith('.toml'))
  for (const filename of roles) {
    const source = readFileSync(new URL(filename, agents), 'utf8')
    if (!source.split(/\r?\n/).includes(`name = "${filename.slice(0, -5)}"`)
      || !/^description = ".+"$/m.test(source.replace(/\r\n/g, '\n'))
      || !/^developer_instructions = """/m.test(source)) {
      throw new Error(`Missing role metadata: ${filename}`)
    }
  }
  console.log(`Project metadata: ${roles.length} role files.`)
}

function skills() {
  const directory = new URL('.agents/skills/', root)
  const lock = JSON.parse(readFileSync(new URL('skills-lock.json', root), 'utf8'))
  const projectSkills = readdirSync(directory, { withFileTypes: true })
    .filter(entry => entry.isDirectory() && entry.name.startsWith('duonest-'))
    .map(entry => entry.name)
  const sharedSkills = [...projectSkills, 'frontend-skill', 'impeccable', 'ui-ux-pro-max']
  for (const name of sharedSkills) {
    const content = readFileSync(new URL(`${name}/SKILL.md`, directory), 'utf8')
    const frontmatter = /^---\r?\n([\s\S]*?)\r?\n---\r?\n/.exec(content)?.[1] ?? ''
    if (!frontmatter.split(/\r?\n/).includes(`name: ${name}`) || !/^description:\s*(\S|>)/m.test(frontmatter)) {
      throw new Error(`Invalid shared skill frontmatter: ${name}`)
    }
  }
  for (const name of ['frontend-skill', 'impeccable', 'ui-ux-pro-max']) {
    const recorded = lock.skills[name]
    if (!/^[a-f0-9]{40}$/.test(recorded?.commit ?? '')
      || recorded.computedHash !== skillDigest(new URL(`${name}/`, directory))) {
      throw new Error(`Shared skill source pin or content differs: ${name}`)
    }
  }
  console.log(`Verified ${sharedSkills.length} repository skill entry points.`)
}

function skillDigest(directory) {
  const files = []
  function collect(folder, prefix) {
    for (const entry of readdirSync(folder, { withFileTypes: true })) {
      if (['.git', '__pycache__', '__pypackages__', 'metadata.json'].includes(entry.name)) continue
      const path = prefix + entry.name
      const encodedName = encodeURIComponent(entry.name)
      if (entry.isDirectory()) {
        collect(new URL(`${encodedName}/`, folder), `${path}/`)
        continue
      }
      if (!entry.isFile()) throw new Error(`Unexpected non-file in shared skill: ${path}`)
      const bytes = readFileSync(new URL(encodedName, folder))
      const content = bytes.includes(0)
        ? bytes
        : Buffer.from(bytes.toString('latin1').replaceAll('\r\n', '\n'), 'latin1')
      files.push({ path: Buffer.from(path), content })
    }
  }
  collect(directory, '')
  // Match the portable folder checksum used by skills-lock.json.
  const hash = createHash('sha256')
  files.sort((first, second) => Buffer.compare(first.path, second.path))
  for (const { path, content } of files) {
    hash.update(path).update('\0').update(String(content.length)).update('\0').update(content)
  }
  return hash.digest('hex')
}

function handoff() {
  const slug = args[0]
  if (!slug || !/^[a-z0-9][a-z0-9-]{0,47}$/.test(slug)) {
    throw new Error('Provide a short lowercase task identifier using letters, numbers and hyphens.')
  }
  const directory = new URL('.codex/local/handoffs/', root)
  const date = new Date().toISOString().slice(0, 10)
  const name = `${date}-${slug}-${randomUUID().slice(0, 8)}.md`
  const head = command('git', ['rev-parse', 'HEAD']).trim()
  mkdirSync(directory, { recursive: true })
  writeFileSync(new URL(name, directory), [
    `# ${slug}`, '', `Date: ${date}`, `Base commit: ${head}`, '',
    '## Goal and scope', '', '## Decisions and relevant files', '',
    '## Changes and working tree state', '', '## Verification and gaps', '',
    '## Next concrete step', '',
  ].join('\n'), { flag: 'wx' })
  console.log(`.codex/local/handoffs/${name}`)
}

try {
  if (action === 'docs') docs()
  else if (action === 'config') config()
  else if (action === 'skills') skills()
  else if (action === 'handoff') handoff()
  else throw new Error('Usage: node tools/agent/verify.mjs <config|docs|skills|handoff>')
} catch (error) {
  console.error(error.message)
  process.exitCode = 1
}
