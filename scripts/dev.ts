import { spawn, spawnSync, type SpawnOptions } from 'node:child_process'
import { existsSync } from 'node:fs'
import { writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { DUONEST_EMULATOR_PROJECT_ID } from '../utils/firebaseEmulatorProject'

const args = process.argv.slice(2)

function run(command: string, args: string[], options: SpawnOptions = {}) {
  return new Promise<void>((resolve, reject) => {
    const child = spawn(command, args, { stdio: 'inherit', ...options })
    child.once('error', reject)
    child.once('exit', (code, signal) => {
      if (code === 0 || signal === 'SIGINT' || code === 130) resolve()
      else reject(new Error(`${command} zakończył działanie (${code ?? signal}).`))
    })
  })
}

function startNuxt(args: string[], host: string) {
  return run(process.execPath, ['node_modules/nuxt/bin/nuxt.mjs', 'dev', '--host', host, ...args])
}

if (args[0] === '--emulator-child') {
  const { seedDevFirebase } = await import('./seed-dev-firebase')
  await seedDevFirebase()
  process.env.DUONEST_DEV_FIREBASE_READY = '1'
  const games = new AbortController()
  if (!process.env.NUXT_PUBLIC_MINIGAME_SERVER_URL) {
    const cwd = fileURLToPath(new URL('../minigames/', import.meta.url))
    if (existsSync(new URL('../minigames/node_modules/@colyseus/core/package.json', import.meta.url))) {
      void run(process.execPath, ['node_modules/tsx/dist/cli.mjs', 'watch', '--clear-screen=false', 'server.mjs'], {
        cwd,
        env: { ...process.env, GOOGLE_CLOUD_PROJECT: DUONEST_EMULATOR_PROJECT_ID, PORT: '2567' },
        signal: games.signal
      }).catch(error => {
        if (!games.signal.aborted) console.error('Serwer minigier zakończył działanie.', error.message)
      })
    } else {
      console.warn('Minigry wymagają instalacji zależności poleceniem npm ci --prefix minigames.')
    }
  }
  try {
    await startNuxt(['--no-fork', ...JSON.parse(process.env.DUONEST_DEV_NUXT_ARGS ?? '[]')], '127.0.0.1')
  } finally {
    games.abort()
  }
} else if (process.env.FIREBASE_USE_EMULATORS === '1') {
  await run(process.execPath, [process.env.npm_execpath!, '--prefix', 'functions', 'run', 'build'])
  // Local placeholders keep the Functions emulator from looking up cloud secrets.
  await writeFile('functions/.secret.local', 'APNS_KEY_PRODUCTION=local\nAPNS_KEY_SANDBOX=local\nRESEND_API_KEY=local\nLASTFM_API_KEY=local\nLASTFM_SHARED_SECRET=local\nTMDB_API_KEY=local\n', { flag: 'wx' })
    .catch((error: NodeJS.ErrnoException) => { if (error.code !== 'EEXIST') throw error })

  const env: NodeJS.ProcessEnv = { ...process.env, DUONEST_DEV_NUXT_ARGS: JSON.stringify(args) }
  // An open Windows terminal may still have the environment from before Java was installed.
  if (process.platform === 'win32' && !env.JAVA_HOME) {
    const javaHome = spawnSync('powershell.exe', [
      '-NoProfile', '-NonInteractive', '-Command',
      "[Console]::OutputEncoding = [System.Text.Encoding]::UTF8; [Environment]::GetEnvironmentVariable('JAVA_HOME', 'User')"
    ], { encoding: 'utf8' }).stdout?.trim()
    if (javaHome) env.JAVA_HOME = javaHome
  }

  await run(`firebase emulators:exec --ui --project ${DUONEST_EMULATOR_PROJECT_ID} --only auth,firestore,database,storage,functions "node --import tsx scripts/dev.ts --emulator-child"`, [], {
    shell: true,
    env
  })
} else {
  await startNuxt(args, '0.0.0.0')
}
