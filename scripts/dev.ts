import { spawn, spawnSync } from 'node:child_process'
import { writeFile } from 'node:fs/promises'
import { DUONEST_EMULATOR_PROJECT_ID } from '../utils/firebaseEmulatorProject'

const args = process.argv.slice(2)

function run(command: string, args: string[], options: { shell?: boolean; env?: NodeJS.ProcessEnv } = {}) {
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
  await startNuxt(['--no-fork', ...JSON.parse(process.env.DUONEST_DEV_NUXT_ARGS ?? '[]')], '127.0.0.1')
} else if (process.env.FIREBASE_USE_EMULATORS === '1') {
  await run(process.execPath, [process.env.npm_execpath!, '--prefix', 'functions', 'run', 'build'])
  // Local placeholders keep the Functions emulator from looking up cloud secrets.
  await writeFile('functions/.secret.local', 'APNS_KEY_PRODUCTION=local\nAPNS_KEY_SANDBOX=local\nRESEND_API_KEY=local\n', { flag: 'wx' })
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
