import { getApp, getApps, initializeApp } from 'firebase/app'
import { connectDatabaseEmulator, getDatabase } from 'firebase/database'
import { connectFirestoreEmulator, getFirestore } from 'firebase/firestore'
import { connectAuthEmulator } from 'firebase/auth'
import { connectStorageEmulator, getStorage } from 'firebase/storage'
import { databaseUrlForProject, DUONEST_PROJECT_ID } from '../functions/src/firebaseProject'
import { getDuoAuth } from './firebaseAuthInstance'
import { DUONEST_EMULATOR_PROJECT_ID } from './firebaseEmulatorProject'

const emulatorApps = import.meta.dev ? ((globalThis as typeof globalThis & { __duonestEmulatorApps?: WeakSet<object> })
  .__duonestEmulatorApps ??= new WeakSet<object>())
  : undefined

export function getDuoFirebase() {
  const useEmulators = import.meta.dev && useAppConfig().firebaseUseEmulators
  const projectId = useEmulators ? DUONEST_EMULATOR_PROJECT_ID : DUONEST_PROJECT_ID
  const app = getApps().some(candidate => candidate.name === '[DEFAULT]')
    ? getApp()
    : initializeApp({
        apiKey: useEmulators ? 'fake-emulator-key' : 'AIzaSyBrxtidFifD4vlf9OPSu9jkMWJLVsJAKV8',
        authDomain: `${projectId}.firebaseapp.com`,
        projectId,
        storageBucket: useEmulators ? `${projectId}.appspot.com` : `${projectId}.firebasestorage.app`,
        messagingSenderId: '273218538953',
        appId: useEmulators ? '1:000000000000:web:duonestdev' : '1:273218538953:web:f8daf30bf01ae40a66ec18',
        databaseURL: useEmulators ? `https://${projectId}.firebaseio.com` : databaseUrlForProject(projectId)
      })
  if (app.options.projectId !== projectId) throw new Error('Nieprawidłowy projekt Firebase.')

  const auth = getDuoAuth(app)
  const db = getFirestore(app)
  // Always use the default SDK instance keyed by the Firebase app.
  const rtdb = app.options.databaseURL ? getDatabase(app) : null
  const storage = getStorage(app)

  if (import.meta.dev && useEmulators && emulatorApps && !emulatorApps.has(app)) {
    connectAuthEmulator(auth, 'http://127.0.0.1:9099', { disableWarnings: true })
    connectFirestoreEmulator(db, '127.0.0.1', 8080)
    if (rtdb) connectDatabaseEmulator(rtdb, '127.0.0.1', 9000)
    connectStorageEmulator(storage, '127.0.0.1', 9199)
    emulatorApps.add(app)
  }

  return { app, auth, db, rtdb, storage }
}
