import assert from 'node:assert/strict'
import { exec } from 'node:child_process'
import { readFile } from 'node:fs/promises'
import { promisify } from 'node:util'
import { applicationDefault, cert } from 'firebase-admin/app'
import { DUONEST_PROJECT_ID } from '../functions/src/firebaseProject'
import { DUONEST_EMULATOR_PROJECT_ID } from '../utils/firebaseEmulatorProject'

type CliTokens = { access_token?: string; expires_at?: number }
export const loopback = /^(127\.0\.0\.1|localhost):\d+$/
const cli = promisify(exec)

async function cliTokens(): Promise<CliTokens | undefined> {
  const { stdout } = await cli('firebase login:list --json', { timeout: 10_000, windowsHide: true })
  return JSON.parse(stdout).result?.[0]?.tokens
}

export async function productionToken() {
  const credentialsPath = process.env.FIREBASE_SERVICE_ACCOUNT_PATH
  if (credentialsPath || process.env.GOOGLE_APPLICATION_CREDENTIALS) {
    try {
      const credential = credentialsPath
        ? cert(JSON.parse(await readFile(credentialsPath, 'utf8')))
        : applicationDefault()
      return (await credential.getAccessToken()).access_token
    } catch {
      throw new Error('Nie udało się uwierzytelnić dostępu do produkcji skonfigurowanymi poświadczeniami.')
    }
  }

  // Firebase CLI returns session credentials in JSON. Keep the output in memory.
  try {
    let tokens = await cliTokens()
    if (tokens?.access_token && (tokens.expires_at ?? 0) <= Date.now() + 60_000) {
      await cli('firebase projects:list --json', { timeout: 15_000, windowsHide: true })
      tokens = await cliTokens()
    }
    if (tokens?.access_token) return tokens.access_token
  } catch {
    // CLI errors may include captured command output.
  }
  throw new Error('Zaloguj się przez firebase login lub skonfiguruj GOOGLE_APPLICATION_CREDENTIALS.')
}

export function petStorageTarget(production: boolean) {
  const project = production ? DUONEST_PROJECT_ID : DUONEST_EMULATOR_PROJECT_ID
  const host = process.env.FIREBASE_STORAGE_EMULATOR_HOST ?? ''
  if (production) {
    assert.ok(!host && !process.env.FIRESTORE_EMULATOR_HOST, 'Wyłącz zmienne emulatorów przed publikacją.')
  } else {
    assert.match(host, loopback)
  }
  const storage = production ? 'https://storage.googleapis.com' : `http://${host}`
  const bucket = `${project}.${production ? 'firebasestorage.app' : 'appspot.com'}`
  return { project, storage, bucket }
}

export async function petSyncRequest(production: boolean) {
  const authorization = `Bearer ${production ? await productionToken() : 'owner'}`
  return (url: string, options?: RequestInit) => fetch(url, {
    signal: AbortSignal.timeout(20_000), redirect: 'error', ...options,
    headers: { Authorization: authorization, ...options?.headers }
  })
}
