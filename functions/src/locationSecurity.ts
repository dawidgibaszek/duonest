import type { Firestore, Transaction } from 'firebase-admin/firestore'

async function locationSecurityMode(db: Firestore, tx?: Transaction) {
  const ref = db.collection('location_security').doc('config')
  const snapshot = await (tx ? tx.get(ref) : ref.get())
  const config = snapshot.data()
  return config === undefined ? false : config.e2eeOnly
}

export async function legacyLocationAllowed(db: Firestore, tx?: Transaction) {
  return await locationSecurityMode(db, tx) === false
}

export async function locationE2eeOnly(db: Firestore, tx?: Transaction) {
  return await locationSecurityMode(db, tx) === true
}

export function locationHistoryFeatureEnabled() {
  return process.env.DUO_LOCATION_HISTORY_ENABLED === 'true' ||
    (process.env.FUNCTIONS_EMULATOR === 'true' && process.env.GCLOUD_PROJECT === 'demo-duonest')
}
