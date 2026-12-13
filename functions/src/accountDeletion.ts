import { createHash, randomBytes } from 'node:crypto'
import type { Auth } from 'firebase-admin/auth'
import type { Database } from 'firebase-admin/database'
import { FieldPath, FieldValue, type BulkWriter, type DocumentSnapshot, type Firestore, type Query, type Timestamp } from 'firebase-admin/firestore'
import { accountDeletionRef, disconnectPartnership, mirrorMembership } from './duoAccount'
import { DuoDataError } from './partnershipAccess'
import { avatarBucket } from './profileAvatar'

const sharedOwners = {
  daily_doodles: 'author_id',
  events: 'created_by',
  meals: 'created_by',
  milestones: 'created_by',
  mood_logs: 'user_id',
  movies: 'added_by',
  nudges: 'sender_id',
  partnership_doodles: 'author_id',
  savings_contributions: 'user_id',
  savings_goals: 'created_by',
  shopping_items: 'added_by',
  tasks: 'created_by',
  wishlist_items: 'created_by'
} as const

const day = 86_400_000
const receiptRef = (db: Firestore, receipt: string) => db.collection('account_deletions')
  .doc(`receipt-${createHash('sha256').update(receipt).digest('hex')}`)

type RequestedDeletion = { deleted: false; pending: true; receipt: string; expectedBy: string } | { deleted: true; pending: false }

interface Deletion {
  uid: string
  profileIds: string[]
  pairs: { id: string; memberIds: string[] }[]
  receipt?: string
  expectedBy?: string
}

function safeId(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && !value.includes('/') && value !== '.' && value !== '..'
}

export async function beginAccountDeletion(db: Firestore, uid: string, authTime: number): Promise<RequestedDeletion> {
  const age = Date.now() - authTime * 1000
  if (!Number.isSafeInteger(authTime) || age < -60_000 || age > 5 * 60_000) {
    throw new DuoDataError(401, 'account_recent_login_required')
  }
  const ref = accountDeletionRef(db, uid)
  const receipt = randomBytes(32).toString('base64url')
  const startedAt = Date.now()
  const expectedBy = new Date(startedAt + day).toISOString()
  const pending = { deleted: false, pending: true, receipt, expectedBy } as const
  return db.runTransaction(async tx => {
    const existing = await tx.get(ref)
    if (existing.exists) {
      const request = existing.data() as Deletion
      if (request.uid !== uid) return { deleted: true, pending: false }
      if (request.receipt && request.expectedBy) {
        return { deleted: false, pending: true, receipt: request.receipt, expectedBy: request.expectedBy }
      }
      tx.update(ref, { receipt, expectedBy })
      tx.create(receiptRef(db, receipt), { expectedBy, expiresAt: new Date(startedAt + 30 * day) })
      return pending
    }
    const profiles = db.collection('profiles')
    const [owned, direct] = await Promise.all([
      tx.get(profiles.where('auth_user_id', '==', uid)),
      tx.get(profiles.doc(uid))
    ])
    const refs = new Map<string, DocumentSnapshot>(owned.docs.map(doc => [doc.id, doc]))
    if (direct.exists && !direct.get('auth_user_id')) refs.set(direct.id, direct)
    const candidates = [...new Set([...refs.values()].map(profile => profile.get('partnership_id')).filter(safeId))]
    const pairs = await Promise.all(candidates.map(async id => {
      const pair = await tx.get(db.collection('partnerships').doc(id))
      const profileIds = [pair.get('partner1_id'), pair.get('partner2_id')].filter(safeId)
      if (!profileIds.some(profileId => refs.has(profileId))) return null
      const members = await Promise.all(profileIds.map(profileId => tx.get(profiles.doc(profileId))))
      return { id, memberIds: [...new Set([uid, ...members.map(profile => profile.get('auth_user_id')).filter(safeId)])] }
    }))
    const deletion: Deletion = {
      uid,
      profileIds: [...refs.keys()],
      pairs: pairs.filter(pair => pair !== null),
      receipt,
      expectedBy
    }
    tx.create(ref, deletion)
    tx.create(receiptRef(db, receipt), { expectedBy, expiresAt: new Date(startedAt + 30 * day) })
    return pending
  })
}

export async function getAccountDeletionStatus(db: Firestore, receipt: unknown) {
  if (typeof receipt !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(receipt)) return null
  const result = await receiptRef(db, receipt).get()
  const expiresAt = result.get('expiresAt') as Timestamp | undefined
  if (!expiresAt || expiresAt.toMillis() <= Date.now()) return null
  const completedAt = result.get('completedAt')
  return completedAt
    ? { status: 'complete' as const, completedAt }
    : { status: 'pending' as const, expectedBy: result.get('expectedBy') }
}

async function eraseQueries(
  db: Firestore, queries: Query[], write: (writer: BulkWriter, doc: DocumentSnapshot) => Promise<unknown> =
    (writer, doc) => writer.delete(doc.ref)
) {
  const writer = db.bulkWriter()
  let writeError: unknown
  try {
    for (const query of queries) {
      for await (const doc of query.stream() as AsyncIterable<DocumentSnapshot>) {
        void write(writer, doc).catch(error => { writeError = error })
      }
    }
  } finally {
    await writer.close()
  }
  if (writeError) throw writeError
}

async function clearOlderReferences(db: Firestore, profileIds: string[]) {
  const references = {
    events: ['completed_by'],
    meals: ['cook_id'],
    milestones: ['assigned_to'],
    shopping_items: ['completed_by'],
    tasks: ['assigned_to', 'completed_by'],
    wishlist_items: ['for_user_id']
  }
  await Promise.all(profileIds.flatMap(id => [
    eraseQueries(db, [db.collection('movies').where(new FieldPath('reviews', id, 'rating'), '>=', 0)],
      (writer, doc) => writer.update(doc.ref, new FieldPath('reviews', id), FieldValue.delete())),
    ...Object.entries(references).flatMap(([collection, fields]) => fields.map(field =>
      eraseQueries(db, [db.collection(collection).where(field, '==', id)],
        (writer, doc) => writer.update(doc.ref, { [field]: FieldValue.delete() }))))
  ]))
}

async function ignoreMissingAuthUser(operation: Promise<unknown>) {
  try {
    await operation
  } catch (error) {
    if ((error as { code?: string })?.code !== 'auth/user-not-found') throw error
  }
}

export async function completeAccountDeletion(db: Firestore, rtdb: Database | null, auth: Auth, uid: string) {
  const ref = accountDeletionRef(db, uid)
  const deletion = (await ref.get()).data() as Deletion | undefined
  if (deletion?.uid !== uid) return
  if (!rtdb) throw new DuoDataError(503, 'Nie można teraz usunąć konta.')

  // Disable sign-ins before cleanup. The request document survives a failed invocation.
  await ignoreMissingAuthUser(auth.updateUser(uid, { disabled: true }))

  for (const pair of deletion.pairs) {
    await disconnectPartnership(db, rtdb, { uid }, pair.id)
    const pairRef = db.collection('partnerships').doc(pair.id)
    if ((await pairRef.get()).exists) throw new Error('Partnership still active during account deletion')
    await Promise.all(pair.memberIds.map(memberId => mirrorMembership(db, rtdb, memberId)))
    await Promise.all([
      db.recursiveDelete(pairRef),
      db.recursiveDelete(db.collection('partnership_locations').doc(pair.id)),
      eraseQueries(db, [
        ...Object.keys(sharedOwners).map(collection => db.collection(collection).where('partnership_id', '==', pair.id)),
        db.collection('minigame_pending').where('partnershipId', '==', pair.id),
        db.collection('widget_read_sessions').where('partnershipId', '==', pair.id)
      ]),
      rtdb.ref().update({
        [`live/pet/${pair.id}`]: null,
        [`live/music/${pair.id}`]: null,
        [`live/presence_v2/duonest_channel_${pair.id}`]: null,
        [`live/transient/duonest_channel_${pair.id}`]: null,
        [`revoked_partnerships/${pair.id}/requested_by`]: null,
        [`revoked_partnerships/${pair.id}/revoked`]: true
      })
    ])
  }

  const profileIds = [...new Set([uid, ...deletion.profileIds])]
  await Promise.all([
    ...deletion.profileIds.map(id => db.recursiveDelete(db.collection('profiles').doc(id))),
    ...deletion.profileIds.flatMap(id => ['partner_profiles', 'music_connections', 'music_presence']
      .map(collection => db.collection(collection).doc(id).delete())),
    ...['account_sessions', 'location_history_consents', 'location_history_v3_consents', 'location_grants', 'location_sharing_grants']
      .map(collection => db.recursiveDelete(db.collection(collection).doc(uid))),
    ...['calendar_subscriptions', 'calendar_sources', 'pairing_limits']
      .map(collection => db.collection(collection).doc(uid).delete()),
    db.collection('community_terms').doc(uid).delete(),
    db.recursiveDelete(db.collection('user_blocks').doc(uid)),
    rtdb.ref(`community_terms/${uid}`).remove(),
    eraseQueries(db, [
      db.collection('community_reports').where('reporterUid', '==', uid),
      db.collection('community_reports').where('targetUid', '==', uid)
    ], async (writer, doc) => {
      if (doc.get('status') === 'dismissed' || doc.get('status') === 'disabled') await writer.delete(doc.ref)
    }),
    eraseQueries(db, [
      db.collection('pairing_codes').where('uid', '==', uid),
      db.collection('widget_read_sessions').where('uid', '==', uid),
      ...profileIds.map(id => db.collection('nudges').where('receiver_id', '==', id)),
      ...['push_subscriptions', 'widget_push_tokens'].flatMap(collection => [
        db.collection(collection).where('auth_user_id', '==', uid),
        ...profileIds.map(id => db.collection(collection).where('user_id', '==', id))
      ]),
      ...Object.entries(sharedOwners).flatMap(([collection, owner]) => profileIds.map(id =>
        db.collection(collection).where(owner, '==', id)))
    ]),
    avatarBucket().deleteFiles({ prefix: `avatars/${uid}/` })
  ])
  await eraseQueries(db, [db.collectionGroup('blocked_users').where('uid', '==', uid)])
  await clearOlderReferences(db, profileIds)
  await db.collection('members').doc(uid).delete()
  await mirrorMembership(db, rtdb, uid)
  await ignoreMissingAuthUser(auth.deleteUser(uid))
  await db.runTransaction(async tx => {
    const request = (await tx.get(ref)).data() as Deletion | undefined
    if (request?.uid !== uid) return
    const now = Date.now()
    if (request.receipt) tx.set(receiptRef(db, request.receipt), {
      completedAt: new Date(now).toISOString(), expiresAt: new Date(now + 30 * day)
    })
    // Keep only a short-lived hashed guard against stale in-flight profile creation.
    tx.set(ref, { expiresAt: new Date(now + day) })
  })
}
