import { execFileSync } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import {
  lstatSync, mkdirSync, readFileSync, realpathSync, renameSync, unlinkSync, writeFileSync,
} from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const git = (args, cwd = process.cwd()) => execFileSync('git', ['-c', 'core.fsmonitor=false', ...args], {
  cwd,
  encoding: 'utf8',
  maxBuffer: 8 * 1024 * 1024,
})
const sourceExtensions = /\.(?:[cm]?[jt]sx?|vue|swift|java|kt|rules|s?css)$/u
const sourceRoots = /^(?:(?:components|composables|pages|plugins|middleware|utils|types|server|hosting|public|scripts|security|assets|email-templates|minigames)\/|functions\/(?:src|tests|scripts)\/|android\/app\/src\/|ios\/App\/)/u
const rootFiles = new Set([
  'app.vue', 'error.vue', 'nuxt.config.ts', 'capacitor.config.ts', 'firebase.json',
  'firestore.rules', 'storage.rules', 'firestore.indexes.json', 'database.rules.json',
])
const excluded = /(?:^|\/)(?:\.[^/]+|node_modules|dist(?:-hosting)?|build|coverage|vendor|generated|DerivedData|Pods|xcuserdata)(?:\/|$)|(?:^|\/)[^/]*(?:secret|credential|service[-_]?account|private[-_]?key|token)[^/]*\.(?:[cm]?[jt]sx?|vue|swift|java|kt|rules|s?css)$/iu
const maxFileSize = 1024 * 1024
const routePattern = /^\/api\/[a-z\d][a-z\d/_:-]{0,130}$/iu
const localExtensions = ['', '.ts', '.js', '.mts', '.mjs', '.cts', '.cjs', '.tsx', '.jsx', '.vue', '.css', '.scss']
const executable = fileURLToPath(import.meta.url)
const toolFingerprint = createHash('sha256').update(readFileSync(executable)).digest('hex')

function isSource(file) {
  return !excluded.test(file) && (rootFiles.has(file) || (sourceRoots.test(file) && sourceExtensions.test(file)))
}

function canonical(file) {
  return process.platform === 'win32' ? file.toLowerCase() : file
}

function worktreeFile(root, file) {
  const absolute = path.join(root, file)
  try {
    const stat = lstatSync(absolute)
    if (!stat.isFile() || canonical(realpathSync(absolute)) !== canonical(absolute)) return null
    return { absolute, stamp: [stat.size, stat.mtimeMs, stat.ctimeMs].join(':'), size: stat.size }
  } catch (error) {
    if (error.code === 'ENOENT') return null
    throw error
  }
}

function inventory(root) {
  const tracked = git(['ls-files', '--stage', '-z'], root).split('\0')
  const files = Object.create(null)
  const skipped = []
  for (const entry of tracked.filter(Boolean)) {
    const tab = entry.indexOf('\t')
    const [mode, , stage] = entry.slice(0, tab).split(' ')
    const file = entry.slice(tab + 1)
    if (!isSource(file)) continue
    if (!mode.startsWith('100') || stage !== '0') {
      skipped.push(file)
      continue
    }
    const entryInfo = worktreeFile(root, file)
    if (entryInfo && entryInfo.size <= maxFileSize) files[file] = entryInfo
    else skipped.push(file)
  }
  return { files, skipped: [...new Set(skipped)] }
}

function cachePath(root, create = false) {
  let directory = root
  for (const part of ['.codex', 'cache']) {
    directory = path.join(directory, part)
    try {
      if (create) mkdirSync(directory)
    } catch (error) {
      if (error.code !== 'EEXIST') throw error
    }
    try {
      if (!lstatSync(directory).isDirectory() || canonical(realpathSync(directory)) !== canonical(directory)) {
        throw new Error('The index directory must be a regular directory in this worktree.')
      }
    } catch (error) {
      if (error.code === 'ENOENT') break
      throw error
    }
  }
  return path.join(root, '.codex', 'cache', 'code-index.json')
}

function readCache(root) {
  const file = cachePath(root)
  if (!worktreeFile(root, path.relative(root, file))) return null
  try {
    return JSON.parse(readFileSync(file, 'utf8'))
  } catch (error) {
    if (error instanceof SyntaxError) return null
    throw error
  }
}

function loadParsers(root) {
  const fromRoot = createRequire(path.join(root, 'package.json'))
  const fromFunctions = createRequire(path.join(root, 'functions', 'package.json'))
  try {
    const ts = fromFunctions('typescript')
    if (typeof ts.createSourceFile !== 'function') throw new Error('TypeScript compiler API unavailable')
    const vue = fromRoot('@vue/compiler-sfc')
    return { ts, vue, versions: { typescript: ts.version, vue: vue.version } }
  } catch {
    throw new Error('Install the locked root and functions npm dependencies before building the index.')
  }
}

function parseScript(ts, file, source, offset, result) {
  const script = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true)
  result.parseDiagnostics += script.parseDiagnostics.length
  const lineOf = node => script.getLineAndCharacterOfPosition(node.getStart(script)).line + 1 + offset
  const methods = ['get', 'post', 'put', 'patch', 'delete', 'head', 'options']
  const moduleReference = node => {
    if (node && ts.isStringLiteralLike(node) && /^(?:\.{1,2}\/|[~@]{1,2}\/)/u.test(node.text)) {
      result.modules.push([node.text, lineOf(node)])
    }
  }
  const visit = node => {
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) moduleReference(node.moduleSpecifier)
    if (ts.isCallExpression(node)) {
      const { expression, arguments: args } = node
      const name = ts.isIdentifier(expression) ? expression.text : ''
      if (name === 'require' || expression.kind === ts.SyntaxKind.ImportKeyword) moduleReference(args[0])
      if (args[0] && ts.isStringLiteralLike(args[0]) && routePattern.test(args[0].text)) {
        if (['fetch', '$fetch', 'useFetch'].includes(name)) {
          const options = args[1]
          const method = options && ts.isObjectLiteralExpression(options)
            ? options.properties.find(property => ts.isPropertyAssignment(property) && property.name.getText(script).replace(/['"]/gu, '') === 'method')
            : null
          const literal = method && ts.isStringLiteralLike(method.initializer) ? method.initializer.text.toLowerCase() : null
          if (literal && methods.includes(literal)) result.requests.push([args[0].text, lineOf(node), literal])
          else if (!method && args.length === 1) result.requests.push([args[0].text, lineOf(node), 'get'])
        }
        if (ts.isPropertyAccessExpression(expression) && ts.isIdentifier(expression.expression)
          && expression.expression.text === 'app'
          && methods.includes(expression.name.text)) {
          result.handlers.push([args[0].text, lineOf(node), expression.name.text])
        }
      }
    }
    if (ts.isIdentifier(node) && node.text.length <= 100) {
      const parent = node.parent
      let kind = 'reference'
      if (parent?.name === node && (ts.isDeclarationStatement(parent) || ts.isVariableDeclaration(parent)
        || ts.isMethodDeclaration(parent) || ts.isPropertyDeclaration(parent) || ts.isBindingElement(parent))) {
        const declaration = ts.isBindingElement(parent) ? parent.parent.parent : parent
        const initial = ts.isVariableDeclaration(declaration) ? declaration.initializer : null
        const isRequire = initial && ts.isCallExpression(initial)
          && ts.isIdentifier(initial.expression) && initial.expression.text === 'require'
        kind = isRequire ? 'import' : 'declaration'
      } else if (parent && (ts.isImportSpecifier(parent) || ts.isImportClause(parent) || ts.isNamespaceImport(parent))) {
        kind = 'import'
      } else {
        const callee = parent && ts.isPropertyAccessExpression(parent) && parent.name === node ? parent : node
        if (callee.parent && ts.isCallExpression(callee.parent) && callee.parent.expression === callee) kind = 'call'
      }
      result.symbols.push([node.text, lineOf(node), kind])
    }
    ts.forEachChild(node, visit)
  }
  visit(script)
}

function parseFile(file, snapshot, parsers) {
  const result = {
    stamp: snapshot.stamp, symbols: [], modules: [], requests: [], handlers: [],
    parseDiagnostics: 0,
  }
  const data = readFileSync(snapshot.absolute)
  if (data.includes(0)) return { ...result, excluded: 'binary' }
  let source
  try {
    source = new TextDecoder('utf-8', { fatal: true }).decode(data)
  } catch {
    return { ...result, excluded: 'encoding' }
  }
  if (file.endsWith('.vue')) {
    const { descriptor, errors } = parsers.vue.parse(source, { filename: file, sourceMap: false })
    result.parseDiagnostics += errors.length
    for (const block of [descriptor.script, descriptor.scriptSetup].filter(Boolean)) {
      const suffix = ['ts', 'tsx', 'jsx'].includes(block.lang) ? block.lang : 'js'
      if (block.src && block.src.startsWith('.')) result.modules.push([block.src, block.loc.start.line])
      parseScript(parsers.ts, file + '.' + suffix, block.content, block.loc.start.line - 1, result)
    }
  } else if (/\.[cm]?[jt]sx?$/u.test(file)) {
    parseScript(parsers.ts, file, source, 0, result)
  } else if (/\.(?:swift|java|kt)$/u.test(file)) {
    const lines = source.split(/\r?\n/u)
    for (const [index, line] of lines.entries()) {
      const declaration = line.match(/^\s*(?:(?:public|private|internal|protected|final|static|abstract|override|open|sealed|nonisolated|fileprivate)\s+)*(?:class|struct|protocol|interface|enum|func|fun)\s+([\w$]+)/u)
      if (declaration) result.symbols.push([declaration[1], index + 1, 'declaration'])
    }
  } else if (file === 'firebase.json') {
    const config = JSON.parse(source)
    const hosting = Array.isArray(config.hosting) ? config.hosting : [config.hosting]
    result.firebaseRewrite = hosting.some(item => item?.rewrites?.some(rewrite => rewrite.source === '/api/**'
      && (rewrite.function?.functionId ?? rewrite.function) === 'api'))
  }
  return result
}

function refresh(root, files, previous, head) {
  const parsers = loadParsers(root)
  const reusable = previous?.fingerprint === toolFingerprint
    && JSON.stringify(previous.versions) === JSON.stringify(parsers.versions) ? previous.files : {}
  const next = Object.create(null)
  let parsed = 0
  for (const [file, info] of Object.entries(files)) {
    if (reusable[file]?.stamp === info.stamp) next[file] = reusable[file]
    else {
      next[file] = parseFile(file, info, parsers)
      parsed++
    }
  }
  const value = { fingerprint: toolFingerprint, head, versions: parsers.versions, files: next }
  if (parsed || previous?.head !== head || previous?.fingerprint !== toolFingerprint
    || Object.keys(previous?.files ?? {}).length !== Object.keys(next).length) {
    const destination = cachePath(root, true)
    const temporary = destination + '.' + randomUUID()
    try {
      writeFileSync(temporary, JSON.stringify(value), { flag: 'wx', mode: 0o600 })
      renameSync(temporary, destination)
    } finally {
      try {
        unlinkSync(temporary)
      } catch (error) {
        if (error.code !== 'ENOENT') throw error
      }
    }
  }
  return { value, parsed }
}

function resolveModule(files, from, specifier) {
  let base = /^([~@])\1?\//u.test(specifier)
    ? specifier.replace(/^([~@])\1?\//u, '')
    : path.posix.normalize(path.posix.join(path.posix.dirname(from), specifier))
  if (from.startsWith('functions/tests/') && base.startsWith('functions/lib/')) {
    base = base.replace('functions/lib/', 'functions/src/').replace(/\.js$/u, '.ts')
  }
  const candidates = [
    ...localExtensions.map(ext => base + ext),
    ...localExtensions.slice(1).map(ext => base + '/index' + ext),
    base.replace(/\.js$/u, '.ts'),
  ]
  return candidates.find(candidate => Object.hasOwn(files, candidate) && !files[candidate].excluded)
}

function makeGraph(files) {
  const out = new Map()
  const incoming = new Map()
  const routes = new Map()
  const add = edge => {
    for (const [map, key] of [[out, edge.from], [incoming, edge.to]]) {
      if (!map.has(key)) map.set(key, [])
      map.get(key).push(edge)
    }
  }
  if (files['firebase.json']?.firebaseRewrite) {
    for (const [route, line, method] of files['functions/src/index.ts']?.handlers ?? []) {
      routes.set(method + ' ' + route, line)
    }
  }
  for (const [from, info] of Object.entries(files)) {
    for (const [specifier, line] of info.modules) {
      const to = resolveModule(files, from, specifier)
      if (to) add({ from, to, line, kind: 'import' })
    }
    for (const [route, line, method] of info.requests) {
      const handlerLine = routes.get(method + ' ' + route)
      if (handlerLine) {
        add({ from, to: 'functions/src/index.ts', line, kind: 'http-path', route, method, handlerLine })
      }
    }
  }
  return { out, incoming }
}

function findSymbols(files, name, declarationsOnly) {
  return Object.entries(files).flatMap(([file, info]) => info.symbols
    .filter(([symbol, , kind]) => symbol === name && (!declarationsOnly || kind === 'declaration'))
    .map(([, line, kind]) => ({ file, line, kind })))
}

function resolveTarget(files, query) {
  const file = query.replaceAll('\\', '/').replace(/^\.\//u, '')
  if (Object.hasOwn(files, file) && !files[file].excluded) return file
  const matches = [...new Set(findSymbols(files, query, true).map(match => match.file))]
  if (matches.length === 1) return matches[0]
  if (matches.length === 0) throw new Error('No matching indexed path or declaration.')
  throw new Error('Ambiguous symbol. Use one of these paths: ' + matches.slice(0, 12).join(', '))
}

function impact(incoming, targets) {
  const visited = new Set(targets)
  const pending = targets.map(file => ({ file, depth: 0 }))
  const affected = []
  for (const { file, depth } of pending) {
    if (depth >= 3) continue
    for (const edge of incoming.get(file) ?? []) {
      if (visited.has(edge.from)) continue
      visited.add(edge.from)
      pending.push({ file: edge.from, depth: depth + 1 })
      affected.push({ ...edge, depth: depth + 1 })
    }
  }
  return affected
}

function trace(out, start, end) {
  const pending = [start]
  const visited = new Map([[start, null]])
  for (const file of pending) {
    if (file === end) {
      const edges = []
      for (let edge = visited.get(end); edge; edge = visited.get(edge.from)) edges.unshift(edge)
      return edges
    }
    for (const edge of out.get(file) ?? []) {
      if (visited.has(edge.to)) continue
      visited.set(edge.to, edge)
      pending.push(edge.to)
    }
  }
  return null
}

function cycles(out) {
  const visited = new Set()
  const backEdges = []
  const active = new Set()
  const chain = []
  function visit(file) {
    if (visited.has(file)) return
    visited.add(file)
    active.add(file)
    chain.push(file)
    for (const edge of out.get(file) ?? []) {
      if (edge.kind !== 'import') continue
      if (active.has(edge.to)) backEdges.push([...chain.slice(chain.indexOf(edge.to)), edge.to])
      else visit(edge.to)
    }
    chain.pop()
    active.delete(file)
  }
  for (const file of out.keys()) visit(file)
  return [...new Map(backEdges.map(cycle => [cycle.join('\0'), cycle])).values()]
}

function print(value) {
  console.log(JSON.stringify(value, null, 2))
}

function bounded(items, count) {
  return { total: items.length, results: items.slice(0, count) }
}

function main(args) {
  const [command = 'help', ...input] = args
  if (command === 'help' || command === '--help') {
    console.log('node tools/agent/code-index.mjs <build | status | symbol NAME | refs NAME | impact TARGET | trace FROM TO | changes | cycles> [--limit N]')
    return
  }
  const requestedArgs = { build: 0, status: 0, symbol: 1, refs: 1, impact: 1, trace: 2, changes: 0, cycles: 0 }
  const limitIndex = input.indexOf('--limit')
  const limit = limitIndex === -1 ? 25 : Number(input.splice(limitIndex, 2)[1])
  if (!Object.hasOwn(requestedArgs, command) || input.length !== requestedArgs[command]
    || !Number.isInteger(limit) || limit < 1 || limit > 100) throw new Error('Invalid arguments. Run with --help.')
  const root = realpathSync(git(['rev-parse', '--show-toplevel']).trim())
  const head = git(['rev-parse', 'HEAD'], root).trim()
  const { files, skipped } = inventory(root)
  const previous = readCache(root)
  const changed = Object.entries(files).filter(([file, info]) => previous?.files?.[file]?.stamp !== info.stamp).length
  const deleted = Object.keys(previous?.files ?? {}).filter(file => !Object.hasOwn(files, file)).length
  const stale = changed > 0 || deleted > 0 || previous?.fingerprint !== toolFingerprint || previous?.head !== head
  if (command === 'status') return print({ head, indexedHead: previous?.head, eligible: Object.keys(files).length, stale, changed, deleted, skipped })
  if (command === 'build') {
    const { value, parsed } = refresh(root, files, previous, head)
    const rows = Object.entries(value.files)
    const indexed = rows.filter(([, row]) => !row.excluded)
    const modules = makeGraph(value.files)
    return print({
      head, parserVersions: value.versions, indexed: indexed.length, parsed, reused: rows.length - parsed,
      edges: [...modules.out.values()].flat().length,
      declarations: indexed.reduce((total, [, row]) => total + row.symbols.filter(([, , kind]) => kind === 'declaration').length, 0),
      diagnostics: indexed.filter(([, row]) => row.parseDiagnostics > 0).map(([file, row]) => [file, row.parseDiagnostics]),
      skipped: [...skipped, ...rows.filter(([, row]) => row.excluded).map(([file]) => file)],
    })
  }
  if (!previous || stale) throw new Error('Index missing or stale. Run build before querying.')
  const indexed = previous.files
  const [first, second] = input
  if (command === 'symbol' || command === 'refs') return print(bounded(findSymbols(indexed, first, command === 'symbol'), limit))
  const { out, incoming } = makeGraph(indexed)
  if (command === 'impact') {
    const target = resolveTarget(indexed, first)
    return print({ target, maxDepth: 3, ...bounded(impact(incoming, [target]), limit) })
  }
  if (command === 'trace') {
    const from = resolveTarget(indexed, first)
    const to = resolveTarget(indexed, second)
    const result = trace(out, from, to)
    return print({ from, to, found: result !== null, ...bounded(result ?? [], limit) })
  }
  if (command === 'cycles') return print(bounded(cycles(out), limit))
  const edited = git(['diff', '--no-ext-diff', '--name-only', '-z', 'HEAD', '--'], root).split('\0').filter(file => file && isSource(file))
  const present = edited.filter(file => Object.hasOwn(indexed, file))
  const absent = edited.filter(file => !Object.hasOwn(indexed, file))
  return print({ edited: bounded(edited, limit), absent: bounded(absent, limit), maxDepth: 3, ...bounded(impact(incoming, present), limit) })
}

try {
  main(process.argv.slice(2))
} catch (error) {
  console.error(error.message)
  process.exitCode = 1
}
